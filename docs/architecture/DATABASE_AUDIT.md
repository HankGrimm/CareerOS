# DATABASE_AUDIT — 现有数据模型审查

> 审查基线：`Chozzc/Lujie-Careerkit` v0.5.0，commit `5e8ff81`。
> 本文所有 `文件:行号` 引用均基于该提交；行号会随上游改动漂移，改造前请以 `git blame` 复核。
> 审查方式：只读分析，未修改任何源码、未执行任何迁移。
> 配套阅读：`CURRENT_ARCHITECTURE.md`（整体架构）、`CAREER_PROFILE_DESIGN.md`（新数据层设计）。

---

## 0. 结论速览

| 问题 | 结论 |
|---|---|
| 现有模型能否直接当"职业事实层"？ | **不能**。`ResumeVersion.content` 是"事实 + 表达 + 内部元数据"的混合 JSON，且被多处整份复制。 |
| 现有模型能否作为职业画像的**底座**？ | **部分可以**。`Resume`/`ResumeVersion` 的家族结构、`deletedAt` 软删除范式、`TrashSnapshot` 快照范式、`scripts/migrate.mjs` 渐进迁移范式都可以直接复用。 |
| 缺什么？ | 事实来源（provenance）、用户确认状态、事实版本历史、证据附件、职业偏好、成长记录、跨简历引用关系。**全库 0 处实现**（见 §7）。 |
| 哪些数据绝不能与职业事实混用？ | `Job` / `Application` / `InterviewSession` / `InterviewPreparation`（求职过程数据）、`AgentThread.messages`（原始对话）、`TrashSnapshot`（恢复快照）、`Settings`（运行时配置）。 |

---

## 1. 模型清单与关系

`prisma/schema.prisma` 共 176 行、9 个模型、1 个枚举。

```
Resume (19-28)
  └─1:N─ ResumeVersion (30-51) ──N:0..1── Job (53-73)
             │                              │
             ├─1:N─ Application (75-97) ──1:1┘   (@@unique([jobId]) :94)
             ├─1:N─ InterviewSession (99-121) ───┤
             └─1:N─ InterviewPreparation (123-140)┘

Settings (142-154)        单例，id 固定 "singleton"（:143）
AgentThread (156-166)     独立，无任何外键
TrashSnapshot (168-176)   独立，按 kind + recordId 弱引用
```

关键基数与约束：

| 关系 | 基数 | 删除行为 | 依据 |
|---|---|---|---|
| `Resume` → `ResumeVersion` | 1:N | `onDelete: Cascade` | `schema.prisma:39-40` |
| `Job` → `ResumeVersion` | 0..1:N | `onDelete: SetNull` | `schema.prisma:41-42` |
| `Job` → `Application` | **1:1**（`@@unique([jobId])`） | `onDelete: Cascade` | `schema.prisma:89-90, 94` |
| `ResumeVersion` → `Application` | 0..1:N | `onDelete: SetNull` | `schema.prisma:91-92` |
| `Job`/`ResumeVersion` → `InterviewSession` | 0..1:N | `onDelete: SetNull` | `schema.prisma:113-116` |
| `Job`/`ResumeVersion` → `InterviewPreparation` | 0..1:N | `onDelete: SetNull` | `schema.prisma:132-135` |

**注意**：`Job` 与 `ResumeVersion` 之间是**弱耦合**（`SetNull`）。删掉岗位不会删掉定制简历；删掉简历版本不会删掉面试记录。这是有意设计（保护用户产出），但也意味着**"这份简历当时投的是哪个岗位"在岗位被删后会丢失**——现有代码用 `content._optimizationMeta` 里的 `company/title` 做兜底（`src/lib/career-library.ts:128-133, 381-394`）。

### 1.1 索引

| 模型 | 索引 | 依据 |
|---|---|---|
| `Resume` | `updatedAt` | `schema.prisma:27` |
| `ResumeVersion` | `resumeId` / `jobId` / `updatedAt` | `schema.prisma:48-50` |
| `Job` | `company` / `createdAt` | `schema.prisma:71-72` |
| `Application` | `resumeVersionId` / `updatedAt` + unique `jobId` | `schema.prisma:94-96` |
| `InterviewSession` | `jobId` / `resumeVersionId` / `createdAt` | `schema.prisma:118-120` |
| `InterviewPreparation` | `jobId` / `resumeVersionId` / `createdAt` | `schema.prisma:137-139` |
| `AgentThread` | `updatedAt` | `schema.prisma:165` |
| `TrashSnapshot` | `deletedAt` | `schema.prisma:175` |

**没有任何索引覆盖 `deletedAt`**，而软删除过滤被注入到**每一次**顶层读写（见 §5）。SQLite 下这是全表扫描 + 过滤。当前数据量（单用户本地库）无问题，但职业画像一旦引入"按事实类型 + 确认状态 + 来源"的多维查询，**必须显式加复合索引**。

---

## 2. 逐模型审查

### 2.1 `Resume`（`schema.prisma:19-28`）

```prisma
model Resume {
  id        String   @id @default(cuid())
  name      String
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  versions  ResumeVersion[]
  @@index([updatedAt])
}
```

- **只是一个分组容器**，除了 `name` 没有任何业务字段。历史上有 `content Json`，已在 `20260815170000_redesign_data_relationships` 被 `ALTER TABLE "Resume" DROP COLUMN "content"` 删除（该迁移 `:92`）。
- **没有 `deletedAt`**，不在 `trashModels` 里（`src/lib/db.ts:19`）。删除只发生在 `clearSampleData` 的孤儿清理（`src/lib/repository.ts:260-262`）与 `resetAppDataToSample` 的全量重置（`:162`）。
- `name` 会被 `updateResume` / `updateResumeVersion` 反向同步（`src/lib/repository.ts:463-465`、`:531-533`），但**只在"非岗位定制且无优化基线"时才同步**——避免改一份定制简历把家族名改掉。
- 创建路径：`createResumeVersion` 无 `baseResume` 时在事务里先建 `Resume` 再建 `ResumeVersion`（`:491-496`）；`createTailoredVersionForJob` 在缺少来源版本时同样补建家族 + 基础版本（`:576-581`）。

**对职业画像的含义**：`Resume` 目前是"简历家族"，语义上**不等于**"人"。CareerOS 需要一个明确的"职业档案主体"（Profile Owner）概念，不能直接把 `Resume` 当成画像根节点。

### 2.2 `ResumeVersion`（`schema.prisma:30-51`）—— 最关键的一张表

```prisma
model ResumeVersion {
  deletedAt DateTime?
  id        String   @id @default(cuid())
  name      String
  summary   String
  content   Json          // ← 全部业务内容都在这里
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  resumeId String
  jobId    String?
  ...
}
```

`content` 的**真实**结构（不是 Prisma 声明能看出来的）：

```
ResumeContent                        src/lib/types.ts:11-62
├── editor?      ResumeEditorSettings  types.ts:64-84（模板/主题/已保存 sections）
├── basics       { name, email, phone, city, links[] }
├── profile      { title, summary }
├── education[]  { school, degree, major, gpa?, start, end, highlights[] }
├── experiences[]{ company, role, logo?, start, end, highlights[] }
├── internships[]{ company, role, logo?, start, end, highlights[] }
├── projects[]   { name, role, logo?, highlights[] }
├── skills[]     string
├── awards[]     string
├── customSections[]? { title, content }
├── selfReview   string
└── （schema 之外的三个内部键）
    ├── _tailoringBaseResume   整份基础简历副本
    ├── _optimizationMeta      ResumeOptimizationMeta（types.ts:111-118）
    └── _optimizationStages    GeneralResumeOptimizationStages（resume-optimization-state.ts:10-18）
```

内部键的写入与保护：

- 写入：`attachTailoringBaseResume`（`src/lib/repository.ts:1146-1156`）、`attachGeneralResumeOptimizationState`（`src/lib/resume-optimization-state.ts:20-32`）。
- 白名单：`RESUME_INTERNAL_METADATA_KEYS`（`src/lib/resume-content.ts:223-227`）+ `preserveResumeInternalMetadata`（`:229-236`）——**这是全项目唯一一处"编辑内容时保留内部元数据"的显式机制**，任何新的元数据键都必须登记到这个数组，否则会被 `normalizeResumeContent` 的对象展开覆盖掉。
- 复制时剥离：`buildResumeCopy` 显式 `delete` 三个键（`src/lib/resume-library.ts:165-172`）。
- 送 AI 前剥离：`buildAiResumeSnapshot`（`src/lib/ai/resume-snapshot.ts:4-7`）。
- 类型断言是 `as ResumeContent`（`repository.ts:1155`），**三个内部键在类型系统里不存在**，只能靠运行时 `isRecord` 探测（`repository.ts:870-872`、`career-library.ts:413-416`、`resume-library.ts:155-156`）。

**结论：`ResumeVersion.content` 不能作为职业事实层**，理由见 §4。

### 2.3 `Job`（`schema.prisma:53-73`）

- 字段：`company / title / city / source / jd / link / deadline? / analysis Json?`。
- **没有 `deletedAt`**。删除语义是"清空 + 软删子项"：`deleteJobWithApplications` 先 `clearJobAnalysis`（把 `jd` + `analysis` 存进 `TrashSnapshot`，再把 `Job.jd` 置空、`analysis` 置 `DbNull`），然后软删所有关联的面试/准备/投递/简历版本（`src/lib/repository.ts:819-831`、`:833-839`）。**Job 行本身保留**，只是被"掏空"。
- `analysis` 是规则版 JD 解析结果 `JobAnalysis`（`src/lib/types.ts:100-109`），由 `analyzeJobInput` 生成（`src/lib/job-analysis.ts:43-76`）——**纯关键词匹配 + 正则截取**，不含模型调用。`company`/`title` 在规则版里是占位符 `"待填写公司"`/`"待分析岗位"`（`:48-49, 67-68`）。
- 占位符清洗有一整套机制：`placeholderJobLabel` 正则（`repository.ts:1195`）、`cleanJobLabel`（`:1188-1193`）、`preserveConfirmedJobLabel`（`:1197-1200`）——**已确认的标签不会被 AI 覆盖**。这是"AI 不得改写已确认事实"的一个现有实现样本。
- 去重：`createJob` 在 `company/title/jd`（+ 可选 city/link）完全一致时复用已有行；命中多条则报错要求用户消歧（`repository.ts:633-644`）。
- `analysis` 会被 `updateJobDescription` 置空（`:841-846`）——JD 一改，分析作废。

**对职业画像的含义**：`Job` 是**外部岗位信息**，与"我的职业事实"无关。它可以继续作为"岗位要求侧"的输入，但绝不能被写入画像。

### 2.4 `Application`（`schema.prisma:75-97`）

- 求职过程主表。`@@unique([jobId])`（`:94`）强制"一个岗位一条投递"。
- 字段注释已经表达了语义区分：`appliedAt` = "The date the application was originally submitted"，`stageDate` = "The date the application entered its current status"（`:79-82`）。
- 状态枚举 `ApplicationStatus` 6 值（`:10-17`），DB 层是 `TEXT`（见 `20260815170000` 的 `new_Application` 定义），**没有 DB 级 CHECK 约束**，全靠 Prisma enum + zod。
- 并发保护：`createApplication` 先查再插，`P2002` 时回读（`repository.ts:704-710`）；投递记录在回收站时抛 `ApplicationInTrashError` 引导恢复（`:660-664, 678-681`）。
- `notes` 是纯文本，Agent 只能**追加**不能改写（`src/lib/agent/application-tools.ts:239-243`）。

**对职业画像的含义**：`Application` 是过程数据。它的 `notes` 可能包含用户口述的真实经历线索，但**不能自动升级为职业事实**——需要 Storyteller 走"提取 → 确认 → 入库"流程。

### 2.5 `InterviewSession`（`schema.prisma:99-121`）

四个 JSON 字段各有明确 schema：

| 字段 | 实际结构 | 依据 |
|---|---|---|
| `context Json?` | `{ company, title, jd, resumeName, resume: z.unknown() }` | `src/lib/interview.ts:38-44` |
| `questions Json` | `InterviewQuestion[]`（id/category/prompt/focus/order，9 种 category） | `interview.ts:7-23` |
| `answers Json` | `Record<questionId, { questionId, content, skipped, updatedAt }>` | `interview.ts:31-36, 88` |
| `feedback Json` | `InterviewReport`（overallScore + 4 维 + strengths/improvements/questionReviews/nextActions） | `interview.ts:60-81` |

- **`context.resume` 是整份简历的快照**（`z.unknown()`，无 schema 校验）。读取时若快照缺失才回落到关联的 `resumeVersion.content`（`repository.ts:1099-1105`）。
- `answers` 用 **SQLite `json_patch` 原生 SQL** 增量更新，并且**手写 `deletedAt IS NULL`**（`repository.ts:910-933`）——这正是 `src/lib/db.ts:17-18` 注释要求的。
- `status` 是 `String`（不是 enum），读取时用"是否有 report / 是否有 legacy feedback"反推（`repository.ts:1107, 1114-1115`）。
- 兼容层很厚：`normalizeInterviewQuestions` 处理字符串数组的 legacy 题（`interview.ts:143-160`），`normalizeInterviewAnswers` 按 prompt 反查 questionId（`:162-190`），`legacyFeedback` 保留无法解析的旧复盘（`repository.ts:1120`）。
- 局部删除会生成 `TrashSnapshot`（kind = `questions` / `feedback`），并且恢复时**检查冲突**（`src/lib/trash.ts:88-98`；`repository.ts:1026-1055`）。

**对职业画像的含义**：面试记录里的 `answers` 是**用户真实口述**，是职业事实的**高价值来源**，但当前只是自由文本 + 题目 id，**没有任何结构化抽取**。这是 Storyteller 最应该接入的入口之一（详见 `CAREER_STORYTELLER_DESIGN.md`）。

### 2.6 `InterviewPreparation`（`schema.prisma:123-140`）

`content` 是一个**非常严格**的 schema（`src/lib/interview-preparation.ts:21-85`），且已经内置了"证据状态"语义：

```ts
evidenceStateSchema = z.enum(["direct", "transferable", "not-shown", "gap", "confirm"])  // :16
```

`evidenceMatrix[].state`（`:41-49`）、`capabilityProfile.dimensions[].evidenceLevel`（`strong|partial|limited|unknown`，`:19, :29-40`）、`deepDives[].factsToConfirm`（`:67`）。

**这是全项目唯一已经落地的"事实 vs 呈现"四态模型**，与 `.agents/skills/resume-improvement/SKILL.md:34-38` 的"已确认 / 可迁移 / 未呈现 / 需确认"语义一致。但它：

1. 只存在于**单次面试准备记录的 JSON 内**，不是可复用的事实层；
2. 每次生成都重新从简历 + JD 推断，**不沉淀**；
3. `factsToConfirm` 没有任何后续追踪——用户确认了什么、确认后是否回写简历，**代码里没有实现**。

**对职业画像的含义**：这是最好的**语义参考**——职业画像的确认状态字段应当复用同一套枚举，而不是另造一套。

### 2.7 `Settings`（`schema.prisma:142-154`）

- 单例，`id @default("singleton")`（`:143`）。**没有 `deletedAt`**。
- `aiApiKey` 存的是 **AES-256-GCM 密文**（`src/lib/ai/secrets.ts:6-16`），密钥 = `sha256(LUJIE_SETTINGS_SECRET ?? DATABASE_URL ?? "lujie-careerkit-local")`（`:43-47`）。格式 `v1.<iv>.<tag>.<cipher>`（base64url）。
- 读取链路：`getEffectiveAiSettings` → `decryptLocalSecret`（`src/lib/ai/settings.ts:134-151`）；对外一律走 `redactAiSettings`，只暴露 `hasApiKey` + `apiKeyPreview`（`:117-132`）。
- 维护补丁：`getAiSettingsMaintenancePatch`（`repository.ts:294-307`）在每次 `ensureSettings` 时修正过期默认值——**又是一个"启动时自愈"的现成范式**。
- `sampleDataCleared`（`:152`）控制"用户清过示例数据后不再重新播种"（`repository.ts:54-61`）。

**风险**：`DATABASE_URL` 兜底意味着**只要数据库文件路径不变，密钥就等于数据库文件本身**。职业画像如果引入更敏感的数据（证据附件、第三方链接），需要评估是否沿用同一加密策略。

### 2.8 `AgentThread`（`schema.prisma:156-166`）

```prisma
model AgentThread {
  deletedAt DateTime?
  id        String   @id @default(cuid())
  title     String   @default("新对话")
  messages  String   @default("[]")   // ← JSON 字符串，不是 Json
  summary   String   @default("")     // ← 全项目没有任何读写
  ...
}
```

- `messages` 是 **`String` 而非 `Json`**（`:160`），存的是 `JSON.stringify(UIMessage[])`（`src/lib/agent/thread-store.ts:65`）。读取时用 `storedMessageSchema` 校验（`:7-12`），`parts` 是 `z.array(z.unknown())`——**工具调用的输入/输出/审批状态全在这堆 unknown 里**。
- **`summary` 字段在全项目 0 处读写**：`thread-store.ts` 全文没有 `summary` 字段访问（`createAgentThread` 只写 `title`，`saveAgentThreadMessages` 只写 `messages/title/updatedAt`）。迁移 `20260819150000_add_agent_threads` 建表时就已经有该列。**这是一个"预留但未实现"的跨会话记忆槽位。**
- 乐观锁：`updateMany({ where: { id, updatedAt: expectedDate } })`，`count !== 1` 抛 `AgentThreadConflictError`（`thread-store.ts:63-68`）；`updatedAt` 强制单调递增 `Math.max(Date.now(), expected + 1)`（`:62`）。
- 标题派生：取第一条 user 消息前 28 字符（`:75-87`），只在标题仍为 `"新对话"` 时更新（`:59`）。
- 无外键、无 jobId、无 resumeVersionId——**对话与业务实体之间没有任何结构化关联**，只有工具调用 part 里散落的 id。

**对职业画像的含义**：
1. `messages` 是**原始对话**，包含大量未确认的推测、用户随口说的数字、AI 的建议。**绝不能**当作事实来源直接读取。
2. `summary` 可以作为"会话摘要"的落点，但**记忆必须落在职业画像事实层**，而不是会话摘要（见 `CURRENT_ARCHITECTURE.md` A6）。
3. Storyteller 的"草稿 → 确认"状态**不能**只存在 `messages` 里（见 §7 缺口 G3）。

### 2.9 `TrashSnapshot`（`schema.prisma:168-176`）

```prisma
model TrashSnapshot {
  id String @id @default(cuid())
  kind String        // "job-analysis" | "questions" | "feedback"
  recordId String
  name String
  content Json
  deletedAt DateTime @default(now())
}
```

- **不是软删除表，是"局部内容备份"**。三类 kind：`job-analysis`（`trash.ts:38`）、`questions` / `feedback`（`repository.ts:1043-1045`）。
- 恢复带冲突检测：目标已有新内容时**拒绝恢复**并提示用户（`trash.ts:80-98`），`restoreAllTrash` 才允许 `skipConflicts`（`:67-75`）。
- `purge` 对 `interviewSession` 有特殊保护：存在未恢复的局部快照时**拒绝永久删除**（`trash.ts:104-109`）。
- **没有 `deletedAt` 过滤需求**（它自己就是删除态记录），不在 `trashModels` 里。

**对职业画像的含义**：这是"**不破坏用户数据**"的成熟范式。职业画像的事实版本历史可以复用同样的"快照 + 冲突检测"思路，但**不建议复用同一张表**（kind 语义完全不同，且 `content` 是无 schema 的 `Json`）。

---

## 3. `src/lib/db.ts` 的软删除拦截（必须理解的前提）

```ts
const trashModels = new Set(["ResumeVersion", "Application", "InterviewSession",
                             "InterviewPreparation", "AgentThread"]);           // :19
const activeOperations = new Set(["findUnique", "findUniqueOrThrow", "findFirst",
                                  "findFirstOrThrow", "findMany", "count",
                                  "aggregate", "groupBy", "update", "updateMany"]); // :20
export const prisma = database.$extends({ query: { $allModels: { async $allOperations({...}) {
  if (trashModels.has(model) && activeOperations.has(operation)) {
    filtered.where = { ...filtered.where, deletedAt: null };                    // :23-26
  }
  return query(args);
}}}});
```

必须知道的 5 个后果：

1. **两个客户端**：`database`（原始，`src/lib/db.ts:7-11`）与 `prisma`（扩展，`:21-29`）。回收站操作**必须用 `database`**（`src/lib/trash.ts:2, 23, 49, 63, 70, 89`），否则永远查不到/改不到已删除记录。
2. **只拦顶层**。`include` / 嵌套 `where` 里的关联**不会**被过滤——`getAppData` 的 `include: { job: true, resumeVersion: true }`（`repository.ts:319-326`）会把已软删的 `resumeVersion` 一起带出来（因为 `ResumeVersion` 是被 include 的一侧）。代码靠 `toInterviewSessionRecord` 的快照兜底来消化这个问题（`:1099-1105`）。
3. **`create` / `delete` / `deleteMany` / `upsert` 不在 `activeOperations` 里**——`purge` 的 `deleteMany` 才能真的删（`trash.ts:110`）。
4. **原生 SQL 完全绕过**。`src/lib/db.ts:17-18` 的注释 "Raw SQL writers must check deletedAt explicitly" 对应 `repository.ts:917, 924, 931` 三处手写 `AND "deletedAt" IS NULL`。
5. **新表要软删除，必须同时改 `trashModels` + `trashKinds`（`trash.ts:4`）+ `listTrash` 的 select 分支（`trash.ts:51`）**，否则会出现"数据软删了但回收站看不到"或"回收站能恢复但列表报错"。

---

## 4. 为什么 `ResumeVersion.content` 不能当职业事实层

这是本次审查最重要的结论，展开论证。

### 4.1 同一份事实在库里有多份副本，无主从之分

| 位置 | 内容 | 依据 |
|---|---|---|
| `ResumeVersion.content` | 当前简历全文 | `schema.prisma:35` |
| `ResumeVersion.content._tailoringBaseResume` | 基础简历全文副本 | `repository.ts:1146-1156` |
| `ResumeVersion.content._optimizationStages.draft` | 优化草稿全文副本 | `resume-optimization-state.ts:12, 30` |
| `InterviewSession.context.resume` | 面试当时的简历全文快照 | `interview.ts:43`；`repository.ts:884` |
| `InterviewPreparation.context.resume` | 准备当时的简历全文快照 | `interview-preparation.ts:6`；`repository.ts:984` |
| `TrashSnapshot.content` | 被删的 JD/问答/复盘 | `trash.ts:30, 38, 1043-1045` |

一次 JD 定制会新增 **2 份**全文副本（`content` + `_tailoringBaseResume`）。**没有任何字段标记哪一份是"权威事实"**——`career-library.ts` 只是把 `_tailoringBaseResume` 当作"判断是否为优化版本"的标记（`:126-127, 413-416`），`changedResumeSections` 用它做 diff（`:403-411`）。

### 4.2 定制流程会**改写** `highlights`，而 `highlights` 正是事实载体

`tailorResumeWithAI` 的硬性规则禁止新增事实（`src/lib/ai-service.ts:91-101`），但**允许重写 `highlights` 文案**（规则 2，`:93`）。后置归一化 `normalizeTailoredResume`（`:340-368`）只保证：

- 条目数量与身份字段不变（`matchByIdentity` / `factIdentity`，`:422-448`）；
- `highlights` **可以被整体替换**（`normalizeTextList`，`:450-456`：按索引对齐，模型给多少用多少，缺失则保留原文）；
- `skills` 只能重排（`:458-466`）、`awards` 只能删（`:468-473`）。

也就是说：**"我做了什么、取得了什么结果"这段最核心的事实，在定制版本里已经是 AI 改写后的表达，而不是用户原话**。用它反推职业画像，等于把表达当事实。

### 4.3 编辑器会直接覆盖，没有版本历史

`updateResume`（`repository.ts:453-467`）与 `updateResumeVersion`（`:499-535`）都是**整份 `content` 覆盖写**。`ResumeVersion` 只有 `createdAt/updatedAt`，**没有任何内容版本表**。用户在编辑器里改一条 bullet，旧文本立刻消失（除非被 500ms 自动保存的时序碰巧留下一份未提交版本）。

对比：面试记录有 `TrashSnapshot` 保护（`repository.ts:1041-1053`），岗位 JD 有 `TrashSnapshot` 保护（`:833-839`），**唯独简历内容没有任何历史保护**。

### 4.4 内部元数据与业务内容混在同一 JSON

`_tailoringBaseResume` 等三个键靠 `as ResumeContent` 断言绕过类型系统（`repository.ts:1155`），只能靠 `RESUME_INTERNAL_METADATA_KEYS` 白名单（`resume-content.ts:223-227`）保护。任何新元数据键如果忘记登记，就会被 `normalizeResumeContent` 的 `...content` 展开（`:181`）意外保留或被 `buildResumeCopy` 意外复制。

### 4.5 跨简历引用不存在

用户改 A 简历的项目描述，B 简历里的同一项目**不会**跟着变——因为它们只是两份独立的 JSON 副本。**"一段经历被多份简历引用"这个需求在现有模型里根本无法表达**。

---

## 5. 迁移历史与演进（渐进式迁移的现成范式）

9 个迁移，按时间：

| 迁移 | 做了什么 | 依据 |
|---|---|---|
| `20260624163000_initial_local_schema` | 建 Resume(**含 content**) / ResumeVersion / Job(**含 tags**) / Application(**含 priority**, status 默认 `READY`) / **FollowUpLog** / InterviewSession(jobId NOT NULL) / Settings(**含 provider/model/baseUrl 旧字段**) | 该目录 `migration.sql` |
| `20260716130000_add_interview_preparations` | 建 InterviewPreparation（`resumeKey TEXT NOT NULL`，jobId NOT NULL） | 同上 |
| `20260815090000_remove_follow_up_log` | `DROP TABLE IF EXISTS "FollowUpLog"` | 同上 |
| `20260815170000_redesign_data_relationships` | 数据回填 + `DROP COLUMN Resume.content`（:92）+ `DROP COLUMN Job.tags`（:93）+ 删 `READY` 投递（:96）+ Job/Application 唯一索引（:98-106）+ InterviewSession/Preparation 重建（:108-161） | 同上 |
| `20260815180000_align_redesigned_schema` | 用 `CREATE TABLE "new_X"` + `DROP TABLE` + `RENAME` 重建 5 张表（:4-85），对齐 Prisma 声明 | 同上 |
| `20260819150000_add_agent_threads` | 建 AgentThread（**已含未使用的 `summary`**） | 同上 |
| `20260824090000_track_sample_data_clear` | `Settings.sampleDataCleared` | 同上 |
| `20260926090000_refresh_sample_dates` | 只更新**未被编辑过**的示例日期（`WHERE id = ... AND deadline = <旧值>`） | 同上 |
| `20261112110000_unified_trash` | 5 张表加 `deletedAt` + 建 `TrashSnapshot` | 同上 |

三条可直接复用的经验：

1. **SQLite 的"改列"必须走"建新表 → 拷数据 → 删旧表 → 改名"**（`20260815180000`）。新增职业画像表时，能 `ADD COLUMN` 就别重建表。
2. **数据回填与 schema 变更可以放同一个迁移**（`20260815170000` 先 `INSERT OR IGNORE` / `UPDATE` / `DELETE` 再 `ALTER TABLE`）。但**破坏性回填必须先备份**——`scripts/migrate.mjs:25-33` 就是专门在 `migrate deploy` 之前把 legacy `Resume.content` 抢救成 `legacy-original-*` 版本的。
3. **迁移要幂等 + 向前兼容**：`scripts/migrate.mjs` 先探测 `sqlite_master` 判断是否老库（`:16-20`），再 `PRAGMA table_info("Resume")` 判断是否需要抢救（`:21-22`），最后才 `migrate deploy`（`:55`）。`package.json` 的 `prestart`/`predev` 会自动执行它——**新增画像表必须保证这套流程不会卡住启动**。

---

## 6. 现有数据"能做什么 / 需要扩展 / 不能混用"

### 6.1 可以直接作为职业画像底座

| 现有资产 | 复用方式 |
|---|---|
| `deletedAt` + `src/lib/db.ts:19-28` 拦截 | 新表加 `deletedAt` 并登记进 `trashModels`，即可获得一致的软删除语义 |
| `src/lib/trash.ts` 的 kind 分发 + 冲突检测恢复 | 画像事实的"撤销/恢复"可复用同一套 UX 与 API 形状（`src/app/api/trash/route.ts:6-11`） |
| `TrashSnapshot` 的"快照 + 恢复前冲突检查" | 画像事实版本历史的实现参考（但建议独立表） |
| `scripts/migrate.mjs` 的"先抢救数据再 deploy" | 新增画像表的迁移入口 |
| `evidenceStateSchema` 五态（`interview-preparation.ts:16`） | 画像确认状态的枚举来源 |
| `preserveResumeInternalMetadata` 白名单（`resume-content.ts:223-236`） | 若画像数据需要挂内部元数据，沿用同一白名单模式 |
| `matchByIdentity` / `factIdentity`（`ai-service.ts:422-448`） | 画像事实去重与"AI 输出对齐回原始事实"的算法 |
| `preserveConfirmedJobLabel`（`repository.ts:1197-1200`） | "用户已确认的值不被 AI 覆盖"的实现范式 |
| `buildAiResumeSnapshot`（`ai/resume-snapshot.ts:1-26`） | 画像送 AI 前的隐私裁剪入口（需扩展为画像版） |
| `createInterviewService` 依赖注入（`interview-service.ts:58-131`） | 画像/Storyteller 领域服务的组织方式 |

### 6.2 需要扩展（现有结构不够，但可以在旁边加）

| 需求 | 现状 | 缺口 |
|---|---|---|
| 教育/工作/实习/项目/比赛获奖/技能 | 存在，但只在 `ResumeContent` JSON 里，扁平、无 id、无来源 | 需要独立实体 + 稳定 id + provenance |
| 作品与证据 | **完全没有**。`customSections` 是自由文本；`logo` 只是图片 | 需要证据实体（链接/文件/描述）+ 与事实的关联 |
| 职业偏好 | **完全没有**。`Job.source/city` 是岗位属性，不是用户偏好 | 需要独立的偏好实体 |
| 成长记录 | **完全没有**。`Application.stageDate`、`InterviewSession.completedAt` 是过程时间点，不是成长轨迹 | 需要成长记录实体 |
| 用户确认状态 | 只有 `InterviewPreparation.content` 内部的 `state` / `factsToConfirm`（`interview-preparation.ts:16, 45, 67`），且不落库为可查询字段 | 需要画像事实上的 `confirmationStatus` |
| 事实来源 | **完全没有**。`buildAiResumeSnapshot` 只做隐私裁剪，不记录来源 | 需要 `sourceType` + `sourceRef` |
| 经历版本 | **完全没有**。`ResumeVersion` 是简历版本，不是经历版本 | 需要事实版本表 |
| 跨简历引用 | **完全没有**（§4.5） | 需要引用表 |

### 6.3 绝不能与职业事实混用

| 数据 | 为什么不能混 |
|---|---|
| `Job` / `Job.analysis` | 外部岗位要求。`analysis` 是规则版关键词抽取，含占位符（`job-analysis.ts:48-49, 67-68`），**不是用户事实** |
| `Application` | 求职过程。`notes` 是自由文本，可能含未确认线索 |
| `InterviewSession.questions` | AI 生成的题目，不是用户经历 |
| `InterviewSession.answers` | **用户真实口述**——是高价值**来源**，但需要经 Storyteller 提取 + 用户确认后才能成为事实 |
| `InterviewSession.feedback` | AI 评价（含 `improvedAnswer` 改写建议，`interview.ts:70-79`），**是 AI 生成内容，绝不能当事实** |
| `InterviewPreparation.content` | 全部是 AI 推断（`capabilityProfile` / `evidenceMatrix` / `deepDives`），含 `factsToConfirm` 待确认项 |
| `AgentThread.messages` | 原始对话，含推测、随口数字、AI 建议；`parts` 是 `z.unknown()`（`thread-store.ts:10`），无 schema 可控 |
| `TrashSnapshot.content` | 恢复用快照，无 schema |
| `Settings` | 运行时配置 |
| `ResumeVersion.content._*` | 内部元数据，其中 `_tailoringBaseResume` 只是"另一份简历副本"，不是权威事实 |

---

## 7. 缺口清单（Gap List）

以下每一项在现有代码里检索结果为 **0 处实现**（除注明者）：

| # | 缺口 | 检索依据 |
|---|---|---|
| G1 | **事实来源（provenance）**：没有任何字段记录"这条信息从哪来"（用户口述 / 简历导入 / AI 推断 / 面试回答） | `schema.prisma` 全文无 `source`/`provenance`/`origin` 字段；`src/lib/ai/resume-snapshot.ts` 只做裁剪不记录 |
| G2 | **用户确认状态**：没有可查询的确认字段。唯一语义在 `interview-preparation.ts:16` 的 JSON 内枚举 | 见 §2.6 |
| G3 | **草稿/待确认持久化**：Agent 审批只存在于 `AgentThread.messages` 的 part 里（`thread-store.ts:10` 的 `z.unknown()`），无独立表 | `CURRENT_ARCHITECTURE.md` A5 |
| G4 | **事实版本历史**：简历内容覆盖写（`repository.ts:453-467, 499-535`），无历史表 | §4.3 |
| G5 | **证据/附件**：无任何文件或链接实体。`logo` 是 base64/URL 字符串（`types.ts:36, 44, 53`），无关联关系 | `schema.prisma` 全文 |
| G6 | **职业偏好**：无实体 | `schema.prisma` 全文 |
| G7 | **成长记录**：无实体 | `schema.prisma` 全文 |
| G8 | **跨简历引用**：无关系表 | §4.5 |
| G9 | **稳定事实 id**：`ResumeContent` 的数组元素**没有 id**（`types.ts:24-54`）。编辑器在载入时临时 `generateId()`（`src/stores/resume-store.ts:60-78`），不持久化到 `content` | 这意味着任何"引用某条经历"的需求在数据层无法稳定表达 |
| G10 | **AI 输出与用户确认的边界标记**：`normalizeTailoredResume` 保证了身份字段不变，但**改写后的 `highlights` 与原文无法区分** | `ai-service.ts:340-368, 450-456` |
| G11 | **跨会话记忆**：`AgentThread.summary` 存在但 0 读写 | §2.8 |
| G12 | **`deletedAt` 无索引** | §1.1 |
| G13 | **无 User 实体**：`Settings` 单例（`schema.prisma:143`），全库隐含"单用户" | `CURRENT_ARCHITECTURE.md` A1 |

---

## 8. 对后续设计的硬约束（供 `CAREER_PROFILE_DESIGN.md` / `MIGRATION_PLAN.md` 引用）

1. **不得修改 `ResumeVersion.content` 的现有语义**。它是简历编辑器、导出、预览、面试快照、资料库的共同输入（`src/lib/types.ts:11-62` 被 20+ 模块依赖）。画像层只能**旁路新增**，通过引用表关联。
2. **新增表若要软删除**，必须同步改 `src/lib/db.ts:19`（`trashModels`）、`src/lib/trash.ts:4`（`trashKinds`）、`src/lib/trash.ts:51`（`listTrash` 的 select 分支）、`src/lib/trash.ts:9-13`（`Delegate` 类型）。原生 SQL 写入必须手写 `deletedAt IS NULL`。
3. **不得把画像数据塞进 `getAppData()` 的 `initialData`**（`repository.ts:310-384` 已是全量加载 + 内存过滤，`src/lib/agent/application-tools.ts:70` 有明确注释承认这是临时方案）。画像必须走独立 API + 分页。
4. **事实写入必须幂等**。现有 Agent 写工具靠 `markUnfinishedApprovals` 兜底（`src/lib/agent/message-context.ts:52-62`），不是幂等键——画像写入需要自带幂等键（`CURRENT_ARCHITECTURE.md` A8）。
5. **AI 生成内容必须可区分**。参考 `normalizeTailoredResume` 的身份对齐思路（`ai-service.ts:422-448`）与 `preserveConfirmedJobLabel`（`repository.ts:1197-1200`），画像层需要更强的"字段级来源 + 字段级确认状态"。
6. **迁移必须能通过 `scripts/migrate.mjs` 的前置检查**（探测 `sqlite_master` / `PRAGMA table_info`，`:16-22`），且 `prisma migrate deploy` 幂等。
7. **不得破坏现有回收站语义**。`restoreTrash` / `purge` 的冲突检测（`trash.ts:77-111`）依赖 kind 与 recordId 的弱引用，新增 kind 会影响 `restoreAllTrash` 的行为。
8. **历史面试/准备记录里的简历快照不要回填**（`repository.ts:1099-1105, 1168-1175`）。它们表达"当时的事实"，画像变更不应改写历史（`CURRENT_ARCHITECTURE.md` A9）。
