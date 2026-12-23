# CAREER_PROFILE_DESIGN — 职业画像数据层设计

> 设计基线：`Chozzc/Lujie-Careerkit` v0.5.0，commit `5e8ff81`。
> 本文是**设计方案**，不是已实现代码。所有 `文件:行号` 引用指向现有源码，用于说明设计依据与约束来源。
> 前置阅读：`DATABASE_AUDIT.md`（现状与缺口）、`AGENT_AUDIT.md`（Agent 能力边界）。
> 后续阅读：`CAREER_STORYTELLER_DESIGN.md`（采集流程）、`MIGRATION_PLAN.md`（落地步骤）。

---

## 0. 设计目标与硬约束

### 0.1 要解决的问题

现有 `ResumeVersion.content` 同时承载"事实 + 表达 + 内部元数据"，且被多处整份复制（`DATABASE_AUDIT.md` §4）。职业画像数据层需要满足：

| # | 需求 | 现状缺口 |
|---|---|---|
| R1 | 教育 / 工作 / 实习 / 项目 / 比赛获奖 / 技能 / 作品证据 / 职业偏好 / 成长记录 独立建模 | `DATABASE_AUDIT.md` §6.2 |
| R2 | 用户确认状态（未确认不得成为正式事实） | G2 |
| R3 | 事实来源可追溯 | G1 |
| R4 | 经历版本历史 | G4 |
| R5 | **一段经历被多份简历引用，编辑简历不得覆盖原始事实** | G8、§4.5 |
| R6 | 稳定的事实 id（现有 `ResumeContent` 数组元素无 id） | G9 |
| R7 | AI 生成内容与用户确认内容可区分 | G10 |

### 0.2 硬约束（来自现有代码，不可违背）

| # | 约束 | 依据 |
|---|---|---|
| C1 | **不修改 `ResumeVersion.content` 的语义**。它是编辑器、导出、预览、面试快照、资料库的共同输入 | `src/lib/types.ts:11-62` 被 20+ 模块依赖；`src/lib/resume-adapter.ts:18-131` |
| C2 | 新表若软删除，必须同步改 `trashModels` / `trashKinds` / `listTrash` select / `Delegate` 类型 | `src/lib/db.ts:19`；`src/lib/trash.ts:4, 9-13, 51` |
| C3 | 原生 SQL 写入必须手写 `deletedAt IS NULL` | `src/lib/db.ts:17-18`；实例 `src/lib/repository.ts:910-933` |
| C4 | 画像数据**不得**塞进 `getAppData()` 的 `initialData` | `src/lib/repository.ts:310-384`；`src/lib/agent/application-tools.ts:70` |
| C5 | 迁移必须能通过 `scripts/migrate.mjs` 的前置探测，且 `migrate deploy` 幂等 | `scripts/migrate.mjs:16-22, 55` |
| C6 | 不引入多用户（现有是单例 `Settings`） | `prisma/schema.prisma:143` |
| C7 | 写入必须幂等（现有 Agent 写工具无幂等键） | `src/lib/agent/message-context.ts:59-61` |
| C8 | 历史面试/准备记录里的简历快照不回填 | `src/lib/repository.ts:1099-1105, 1168-1175` |

### 0.3 设计原则

1. **旁路新增，零侵入**。第一阶段只加表，不改任何现有表的列。画像与简历通过**引用表**关联，不通过改 `content` 结构。
2. **单向数据流**：职业事实 → 表达快照 → 简历。编辑简历只改表达快照，**永不**回写事实。
3. **确认优先于写入**。AI 提取的内容默认是草稿；只有用户确认过的字段才进入"正式职业事实"。
4. **复用现有范式**，不造新轮子：软删除用 `src/lib/db.ts` 的 `$extends`；去重用应用层判重（照 `createJob`，`src/lib/repository.ts:633-644`）；版本历史用 append-only 快照（照 `TrashSnapshot`，`src/lib/trash.ts:29-31`）；状态枚举复用 `evidenceStateSchema` 语义（`src/lib/interview-preparation.ts:16`）。
5. **不为了新技术替换成熟模块**。SQLite + Prisma + zod + 现有 repository 风格保持不变。

---

## 1. 总体模型

```
CareerProfile (单例，画像主体)
   │
   ├──< CareerFact (一条经历/技能/获奖，kind 区分)
   │       ├──< CareerFactField      字段级确认状态 + 指向来源
   │       ├──< CareerFactSource     事实来源（可多条）
   │       ├──< CareerFactVersion    append-only 版本历史
   │       └──< CareerFactEvidence >── CareerEvidence (作品与证据)
   │
   ├──< CareerPreference             职业偏好
   ├──< GrowthEntry                  成长记录
   └──< CareerStoryDraft             Storyteller 草稿（见 STORYTELLER 设计）

ResumeVersion (现有，不改)
   └──< ResumeFactLink               引用 + 该简历内的表达快照
           └──> CareerFact

CareerExpression                     职业表达产物（简历段落/面试自我介绍/社交简介/作品集介绍）
   └──< CareerExpressionFactRef      表达引用的事实（可追溯）
```

**关键设计**：`ResumeFactLink` 持有"引用关系 + 该简历里使用的表达快照"。用户编辑简历时，改的是 `ResumeFactLink.expression`，`CareerFact.data` 不动。这是 R5 的实现机制。

---

## 2. Prisma Schema 提案

> 以下为**设计稿**，字段名与关系在实现前需与 `MIGRATION_PLAN.md` 的阶段对齐。
> 所有 `Json` 字段都必须配套 zod schema（照 `src/lib/resume-content.ts:6-69` 的做法），不允许裸 `z.unknown()` 存业务数据。

```prisma
// ── 画像主体 ───────────────────────────────────────────────
model CareerProfile {
  id        String   @id @default("singleton")   // 沿用 Settings 的单例约定（schema.prisma:143）
  name      String   @default("")
  headline  String   @default("")               // 一句话定位（表达层可覆盖）
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  facts       CareerFact[]
  preferences CareerPreference[]
  growth      GrowthEntry[]
  drafts      CareerStoryDraft[]
  expressions CareerExpression[]
  evidences   CareerEvidence[]
}

// ── 职业事实 ───────────────────────────────────────────────
enum CareerFactKind {
  EDUCATION        // 教育经历
  WORK             // 工作经历
  INTERNSHIP       // 实习经历
  PROJECT          // 项目经历
  COMPETITION      // 比赛
  AWARD            // 获奖 / 证书
  SKILL            // 技能
  COURSE           // 课程 / 培训（扩展位）
  VOLUNTEER        // 志愿 / 社团（扩展位）
  OTHER
}

enum CareerFactStatus {
  DRAFT      // AI 提取，尚未提交给用户
  PENDING    // 已展示给用户，等待确认或补充
  CONFIRMED  // 用户已确认（正式职业事实）
  DISPUTED   // 用户标记为有疑问 / 与其他事实冲突
  REVOKED    // 用户撤回（保留记录，不再用于表达）
}

model CareerFact {
  id        String   @id @default(cuid())
  profileId String   @default("singleton")
  profile   CareerProfile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  kind      CareerFactKind
  status    CareerFactStatus @default(DRAFT)
  title     String   @default("")   // 人可读标题，如「腾讯 · 产品经理实习生」
  data      Json                   // 按 kind 判别的结构化内容（zod discriminated union）
  identityKey String @default("")  // 去重键，见 §4.2
  sortOrder Int      @default(0)
  startDate String   @default("")  // 冗余出来便于排序/筛选，格式沿用简历的原文格式
  endDate   String   @default("")

  confirmedAt DateTime?
  confirmedBy String?              // "user" | "import"（预留）
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  deletedAt   DateTime?

  fields    CareerFactField[]
  sources   CareerFactSource[]
  versions  CareerFactVersion[]
  evidences CareerFactEvidence[]
  links     ResumeFactLink[]
  expressionRefs CareerExpressionFactRef[]

  @@index([profileId, kind, status])
  @@index([profileId, status, updatedAt])
  @@index([identityKey])
  @@index([deletedAt])            // 现有表都没给 deletedAt 建索引（DATABASE_AUDIT §1.1），新表补上
}

// ── 字段级确认 ─────────────────────────────────────────────
enum CareerFieldStatus {
  AI_INFERRED  // 模型推断，未经用户确认
  PENDING      // 展示给用户，待确认
  CONFIRMED    // 用户确认
  USER_EDITED  // 用户亲手改过（等价于 CONFIRMED，但保留来源标记）
  REJECTED     // 用户否认
}

model CareerFactField {
  id     String @id @default(cuid())
  factId String
  fact   CareerFact @relation(fields: [factId], references: [id], onDelete: Cascade)

  path   String            // data 内的 JSON Pointer，如 "/highlights/0"、"/company"
  status CareerFieldStatus @default(AI_INFERRED)
  value  Json?             // 该字段当前值（冗余，便于"待确认项"列表查询）
  note   String @default("")   // 用户的批注 / 拒绝理由
  sourceId String?
  source   CareerFactSource? @relation(fields: [sourceId], references: [id], onDelete: SetNull)

  confirmedAt DateTime?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@unique([factId, path])
  @@index([status, updatedAt])
}

// ── 事实来源 ───────────────────────────────────────────────
enum CareerSourceType {
  USER_NARRATION    // 对话口述
  MANUAL_ENTRY      // 表单手工录入
  RESUME_IMPORT     // 从已有简历反向导入
  INTERVIEW_ANSWER  // 模拟面试作答
  AI_INFERENCE      // 模型推断（不得自动确认）
  EXTERNAL_EVIDENCE // 作品 / 证书 / 链接
}

model CareerFactSource {
  id     String @id @default(cuid())
  factId String
  fact   CareerFact @relation(fields: [factId], references: [id], onDelete: Cascade)

  type   CareerSourceType
  refType String @default("")  // "agentThread" | "interviewSession" | "resumeVersion" | "evidence" | ""
  refId   String @default("")  // 对应实体 id（弱引用，不建外键，见 §4.3）
  quote   String @default("")  // 原文摘录，非 MANUAL_ENTRY 时必填
  capturedAt DateTime @default(now())
  note    String @default("")

  fields CareerFactField[]

  @@index([factId])
  @@index([type, refType, refId])
}

// ── 事实版本（append-only）─────────────────────────────────
model CareerFactVersion {
  id     String @id @default(cuid())
  factId String
  fact   CareerFact @relation(fields: [factId], references: [id], onDelete: Cascade)

  version Int
  data    Json      // 当时的完整 data 快照
  status  CareerFactStatus
  changeReason String @default("")   // "user-edit" | "user-confirm" | "ai-suggest" | "revoke" | "import"
  actor   String @default("user")    // "user" | "ai" | "import"
  createdAt DateTime @default(now())

  @@unique([factId, version])
  @@index([factId, createdAt])
}

// ── 作品与证据 ─────────────────────────────────────────────
enum CareerEvidenceKind {
  LINK        // 外部链接（GitHub / 作品集 / 文章）
  FILE        // 本地文件（路径 + 元数据，不存二进制）
  CERTIFICATE // 证书
  DESCRIPTION // 纯文字说明
  REFERENCE   // 推荐信 / 证明人
}

model CareerEvidence {
  id        String @id @default(cuid())
  profileId String @default("singleton")
  profile   CareerProfile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  kind        CareerEvidenceKind
  title       String @default("")
  url         String @default("")
  filePath    String @default("")   // 相对 data/ 的路径；不存 base64（现有 logo 就是 base64/URL 字符串，types.ts:36）
  description String @default("")
  issuedAt    String @default("")
  issuer      String @default("")
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  deletedAt   DateTime?

  facts CareerFactEvidence[]

  @@index([profileId, kind])
  @@index([deletedAt])
}

model CareerFactEvidence {
  id         String @id @default(cuid())
  factId     String
  fact       CareerFact @relation(fields: [factId], references: [id], onDelete: Cascade)
  evidenceId String
  evidence   CareerEvidence @relation(fields: [evidenceId], references: [id], onDelete: Cascade)
  relation   String @default("proves")   // "proves" | "context" | "output"
  createdAt  DateTime @default(now())

  @@unique([factId, evidenceId])
  @@index([evidenceId])
}

// ── 职业偏好 ───────────────────────────────────────────────
model CareerPreference {
  id        String @id @default(cuid())
  profileId String @default("singleton")
  profile   CareerProfile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  category  String   // "role" | "city" | "industry" | "company-type" | "salary" | "availability" | "growth"
  value     String
  priority  Int      @default(0)
  status    CareerFieldStatus @default(PENDING)   // 偏好也需要确认
  sourceId  String?
  note      String   @default("")
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  deletedAt DateTime?

  @@index([profileId, category])
  @@index([deletedAt])
}

// ── 成长记录 ───────────────────────────────────────────────
model GrowthEntry {
  id        String @id @default(cuid())
  profileId String @default("singleton")
  profile   CareerProfile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  occurredAt String   // 原文格式日期
  kind       String   // "milestone" | "learning" | "feedback" | "goal" | "reflection"
  title      String
  content    String   @default("")
  relatedFactId String?
  status     CareerFieldStatus @default(PENDING)
  sourceId   String?
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  deletedAt  DateTime?

  @@index([profileId, occurredAt])
  @@index([deletedAt])
}

// ── 简历引用（核心：单向数据流）────────────────────────────
model ResumeFactLink {
  id              String @id @default(cuid())
  resumeVersionId String
  resumeVersion   ResumeVersion @relation(fields: [resumeVersionId], references: [id], onDelete: Cascade)
  factId          String
  fact            CareerFact @relation(fields: [factId], references: [id], onDelete: Cascade)

  section         String   // "education" | "experiences" | "internships" | "projects" | "skills" | "awards" | "customSections"
  expression      Json     // 该简历内使用的表达快照（zod 校验），编辑简历只改这里
  factVersion     Int      @default(0)   // 绑定时的 CareerFactVersion.version，用于"事实已更新"提示
  sortOrder       Int      @default(0)
  hidden          Boolean  @default(false)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  @@unique([resumeVersionId, factId, section])
  @@index([factId])
}

// ── 职业表达产物 ───────────────────────────────────────────
enum CareerExpressionKind {
  RESUME_SECTION     // 简历段落
  INTERVIEW_INTRO    // 面试自我介绍
  SOCIAL_INTRO       // 社交简介（脉脉/小红书/个人主页）
  LINKEDIN_SUMMARY   // LinkedIn Summary
  PORTFOLIO_PROJECT  // 作品集项目介绍
  COVER_LETTER       // 求职信 / 招呼语
}

model CareerExpression {
  id        String @id @default(cuid())
  profileId String @default("singleton")
  profile   CareerProfile @relation(fields: [profileId], references: [id], onDelete: Cascade)

  kind      CareerExpressionKind
  title     String @default("")
  content   String   // 生成文本
  jobId     String?  // 面向某岗位时关联（弱引用，不建外键，见 §4.3）
  locale    String   @default("zh-CN")
  source    String   @default("ai")   // "ai" | "user"；复用 AiTaskResult.source 语义（ai/tasks.ts:8-12）
  status    CareerFieldStatus @default(AI_INFERRED)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  deletedAt DateTime?

  factRefs CareerExpressionFactRef[]

  @@index([profileId, kind])
  @@index([jobId])
  @@index([deletedAt])
}

model CareerExpressionFactRef {
  id           String @id @default(cuid())
  expressionId String
  expression   CareerExpression @relation(fields: [expressionId], references: [id], onDelete: Cascade)
  factId       String
  fact         CareerFact @relation(fields: [factId], references: [id], onDelete: Cascade)
  factVersion  Int @default(0)
  excerpt      String @default("")   // 该表达中引用的事实片段，用于溯源高亮
  createdAt    DateTime @default(now())

  @@unique([expressionId, factId])
  @@index([factId])
}
```

> `CareerStoryDraft`（Storyteller 草稿表）定义在 `CAREER_STORYTELLER_DESIGN.md` §3，因为它服务于采集流程而非画像本体。

---

## 3. 各实体的设计依据

### 3.1 `CareerProfile` 单例

- **依据**：现有 `Settings.id @default("singleton")`（`prisma/schema.prisma:143`）+ `ensureSettings` 的 upsert 自愈（`src/lib/repository.ts:272-292`）。
- **为什么不建 `User`**：现有全库无用户概念（`DATABASE_AUDIT.md` G13），引入 `User` 会牵动所有表的迁移与鉴权，违反"渐进式迁移"约束。单例 + 预留 `profileId` 字段，未来加多用户时只需把 `id` 从常量改为真实 id，不需要改关系。
- **注意**：`CareerProfile` **不进 `trashModels`**——它不是可删除的业务记录。

### 3.2 `CareerFact` + `data Json`（而非每种类型一张表）

**为什么用判别联合而不是 9 张表**：

| 考量 | 依据 |
|---|---|
| 项目已有大量"zod 校验 Json"的成熟做法 | `src/lib/resume-content.ts:6-69`（`resumeContentSchema`）；`src/lib/interview-preparation.ts:21-85`；`src/lib/interview.ts:7-81` |
| SQLite 下多表 join 成本高于单表 + 索引 | 现有 `getAppData` 已经是 6 个 `findMany` 并行（`src/lib/repository.ts:314-328`），再加 9 张表会让画像查询更重 |
| 新增经历类型（如 `COURSE` / `VOLUNTEER`）不需要迁移 | 加 enum 值 + 一个 zod 分支即可 |
| 事实来源、字段确认、版本、证据、引用这五类关系**对所有类型都一样** | 见 §2，它们是独立表，不随 kind 变化 |

**`data` 的 zod schema 形状**（设计稿，实现时放 `src/lib/career/fact-schema.ts`）：

```ts
export const careerFactDataSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("EDUCATION"),
    school: z.string(), degree: z.string(), major: z.string(), gpa: z.string().optional(),
    start: z.string(), end: z.string(), highlights: z.array(z.string()) }),
  z.object({ kind: z.literal("WORK"),
    company: z.string(), role: z.string(), start: z.string(), end: z.string(),
    highlights: z.array(z.string()), team: z.string().optional(), location: z.string().optional() }),
  z.object({ kind: z.literal("INTERNSHIP"), /* 同 WORK */ }),
  z.object({ kind: z.literal("PROJECT"),
    name: z.string(), role: z.string(), start: z.string().optional(), end: z.string().optional(),
    highlights: z.array(z.string()), link: z.string().optional(), tech: z.array(z.string()).optional() }),
  z.object({ kind: z.literal("COMPETITION"),
    name: z.string(), organizer: z.string().optional(), level: z.string().optional(),
    date: z.string().optional(), result: z.string().optional(), highlights: z.array(z.string()) }),
  z.object({ kind: z.literal("AWARD"),
    name: z.string(), issuer: z.string().optional(), date: z.string().optional() }),
  z.object({ kind: z.literal("SKILL"),
    name: z.string(), level: z.string().optional(), years: z.string().optional() }),
  // COURSE / VOLUNTEER / OTHER 同理
]);
```

字段命名**刻意对齐 `ResumeContent`**（`src/lib/types.ts:24-54` 的 `school/degree/major/gpa/start/end/highlights`、`company/role/start/end/highlights`、`name/role/highlights`）。好处：

1. 从简历反向导入时是**字段直映射**，不需要语义转换（`MIGRATION_PLAN.md` 阶段 2）；
2. 生成简历表达时可以直接复用 `buildTailoredResumeVersion` / `normalizeTailoredResume` 的身份对齐逻辑（`src/lib/resume-versioning.ts:15-41`；`src/lib/ai-service.ts:340-368, 422-448`）；
3. 与 `resumeContentSchema`（`src/lib/resume-content.ts:19-57`）的字段一一对应，便于做"画像 ↔ 简历"的一致性校验。

**刻意扩展的字段**：`WORK/INTERNSHIP` 加 `team` / `location`，`PROJECT` 加 `start` / `end` / `link` / `tech`，`COMPETITION` 加 `organizer` / `level` / `result`。这些是简历模型缺失但职业画像必需的（简历不需要"团队规模"，画像需要）。

### 3.3 `CareerFactField` —— 字段级确认（R2 的核心）

**为什么必须字段级而不是整条确认**：

用户口述一段实习经历时，往往只有部分信息是确定的（"我在腾讯做产品实习，做了 XX 功能"——公司/岗位确定，成果数字不确定）。整条确认会迫使二选一：要么连带未确认内容一起确认（违反"未确认不得成为正式事实"），要么整条卡住。

**`path` 用 JSON Pointer**（`/company`、`/highlights/0`），理由：
- 与 `data` 的 zod schema 一一对应，可反查字段定义；
- `src/lib/resume-review.ts:14-25` 已经有"用结构化 target 定位简历字段"的先例（`{ kind: "highlight", collection, itemIndex, highlightIndex }`），JSON Pointer 是它的通用化；
- `@@unique([factId, path])` 保证一个字段只有一条状态记录。

**状态机**：

```
AI_INFERRED ──(展示给用户)──> PENDING ──(用户确认)──> CONFIRMED
     │                            │                       │
     │                            ├──(用户否认)──> REJECTED │
     │                            │                       │
     └──────────(用户直接改)──────────────────────> USER_EDITED
                                                              │
                                                    (用户撤回整条事实)
                                                              ↓
                                              CareerFact.status = REVOKED
```

**硬规则（必须在代码里强制，不能只靠提示）**：

| 规则 | 实现位置（设计） |
|---|---|
| `CareerSourceType.AI_INFERENCE` 的来源**永远不能**把字段置为 `CONFIRMED` | `src/lib/career/commit.ts` 的状态迁移白名单 |
| `CareerFact.status = CONFIRMED` 要求**所有非可选字段**都是 `CONFIRMED` 或 `USER_EDITED` | 同上，落库前校验 |
| 表达层生成时只读取 `CONFIRMED` / `USER_EDITED` 字段 | `src/lib/career/expression.ts` 的 `readConfirmedFacts()` |
| `REJECTED` 字段在表达层必须被排除，且**不得**用相邻字段"推断补齐" | 同上 |

**与现有 `evidenceStateSchema` 的对应关系**（`src/lib/interview-preparation.ts:16`）：

| 现有枚举 | 画像层对应 |
|---|---|
| `direct` | `CareerFieldStatus.CONFIRMED` + 有 `quote` 来源 |
| `transferable` | 表达层概念，不落在事实层（"可迁移"是**表达**判断，不是事实属性） |
| `not-shown` | 事实层不存在该字段（不是"未确认"，是"没有"） |
| `gap` | 表达层概念 |
| `confirm` | `CareerFieldStatus.PENDING` |

**这个映射很重要**：`transferable` / `gap` **不应该**进入职业画像层——它们是"这份简历相对于这个 JD 的呈现状态"，属于表达层，不是事实属性。混进去会让画像重新退化成"为某个岗位定制的简历"。

### 3.4 `CareerFactSource` —— 事实来源（R3）

**为什么用独立表而不是 `CareerFact.sourceType` 单字段**：

一条事实可能有多重来源：用户在对话里说过（`USER_NARRATION`），后来在模拟面试里又详细描述了一次（`INTERVIEW_ANSWER`），还附了一个 GitHub 链接（`EXTERNAL_EVIDENCE`）。单字段会丢失溯源链。

**`quote` 字段是"不编造"的硬证据**：

- `RESUME_IMPORT` / `USER_NARRATION` / `INTERVIEW_ANSWER` 三类来源**必须**有 `quote`（原文摘录），否则落库前报错。
- 这直接对应 Skill 里的复核问题："每个新增词语和数字能否追溯到简历或用户确认？"（`.agents/skills/resume-improvement/SKILL.md:86`）。
- 现有代码里已经有"原文证据"的语义先例：`ResumeDiagnosisIssue.evidence`（`src/lib/ai/resume-diagnosis.ts:25`）、`InterviewPreparation.evidenceMatrix[].resumeEvidence`（`src/lib/interview-preparation.ts:44`）。但那些是**每次重新推断**，不沉淀。画像层把它沉淀成可查询记录。

**`refType` / `refId` 用弱引用而非外键**：

现有 `TrashSnapshot` 就是这么做的（`kind` + `recordId`，`prisma/schema.prisma:170-171`）。好处是源实体被删（软删或硬删）时来源记录仍可保留并显示"来源已删除"，不会级联丢失溯源。代价是需要应用层校验 `refId` 是否存在——照 `restoreSnapshot` 的做法（`src/lib/trash.ts:83-87`：找不到就返回冲突提示而不是抛异常）。

### 3.5 `CareerFactVersion` —— 经历版本（R4）

**为什么需要**：现有简历内容是整份覆盖写、无历史（`DATABASE_AUDIT.md` §4.3）。用户"补充/修订/撤回"一段经历时，必须能回答"改之前是什么、谁改的、为什么改"。

**设计**：

- **append-only**，只 `create` 不 `update`/`delete`（照 `TrashSnapshot` 的"快照"语义，`src/lib/trash.ts:29-31`）。
- `@@unique([factId, version])` 保证版本号不重复；`version` 由应用层自增（读当前 max + 1，在事务里做）。
- `changeReason` 枚举化：`user-edit` / `user-confirm` / `ai-suggest` / `revoke` / `import`——直接对应需求里的"补充/修订/撤回"。
- **撤销 = 写一个新版本**，不是删记录。`CareerFact.status = REVOKED` 时仍然保留全部版本历史。

**恢复冲突检测**：照 `restoreSnapshot` 的做法（`src/lib/trash.ts:80-98`）——恢复旧版本时若当前 `data` 已被修改，必须提示冲突而不是静默覆盖。

### 3.6 `ResumeFactLink` —— 单向数据流（R5 的核心机制）

这是整个设计里最关键的一张表。

**问题**：一段经历被多份简历引用，用户在简历 A 里改了这段经历的描述。现有模型里这会直接改 `ResumeVersion.content`（`src/lib/repository.ts:453-467, 499-535`），而简历 B 里的同一段经历是另一份独立副本，不会跟着变，也没有任何地方记录"这两份其实说的是同一件事"（`DATABASE_AUDIT.md` §4.5）。

**解法**：把"事实"和"该简历里的表达"彻底分开。

```
CareerFact.data                    ← 唯一权威事实，只由画像层写
        │
        │ 引用
        ↓
ResumeFactLink.expression          ← 该简历内的表达快照，简历编辑器只改这里
        │
        ↓
ResumeVersion.content              ← 现有简历 JSON（保持不变）
```

**三条硬规则**：

| 规则 | 说明 |
|---|---|
| **R5-a** | 写 `ResumeFactLink.expression` **不**写 `CareerFact.data`。任何"编辑简历"的路径都不得触碰事实。 |
| **R5-b** | 写 `CareerFact.data` **不**自动同步 `ResumeFactLink.expression`。事实变更后，链接标记"事实已更新"（比较 `factVersion` 与 `CareerFactVersion.version`），由用户决定是否重新生成表达。 |
| **R5-c** | `ResumeVersion.content` **保持现有结构不变**。`ResumeFactLink` 是旁路元数据，简历导出/预览/面试快照完全不感知它（C1）。 |

**`factVersion` 的作用**：当画像事实更新后，UI 可以提示"这份简历引用的经历已更新，是否刷新表达？"，但**不自动刷新**——因为自动刷新会覆盖用户在简历里做过的个性化表达，等于变相反向覆盖（违反 R5-a 的精神）。

**`section` 字段**：对应 `ResumeContent` 的顶层键（`education` / `experiences` / `internships` / `projects` / `skills` / `awards` / `customSections`，`src/lib/types.ts:24-60`），用于在 UI 里把链接映射回简历的对应区域。

**`@@unique([resumeVersionId, factId, section])`**：同一份简历的同一区块不重复引用同一事实。但**允许**同一事实在不同 section 出现（如一个项目既在 `projects` 又在 `customSections` 里被提及）。

### 3.7 `CareerExpression` + `CareerExpressionFactRef` —— 表达可溯源

**需求**：职业表达层（简历段落 / 面试自我介绍 / 社交简介 / LinkedIn / 作品集介绍）的内容必须能追溯到职业事实，不得为了迎合岗位编造。

**设计**：

- `CareerExpression.content` 是生成文本；`CareerExpressionFactRef` 记录它引用了哪些事实、引用时的版本、以及**在该表达中对应的片段**（`excerpt`）。
- 这样 UI 可以做"高亮溯源"：选中表达里的一句话 → 高亮它来自哪条事实的哪个字段。
- `source` 字段复用 `AiTaskResult.source` 的 `"ai" | "fallback"` 语义（`src/lib/ai/tasks.ts:8-12`），但**画像写入路径要求 `source === "ai"`**（照 `src/lib/agent/workflow-tools.ts:97, 133, 175`）。
- **生成时的硬约束**（实现要点）：
  1. 只读取 `CareerFieldStatus ∈ {CONFIRMED, USER_EDITED}` 的字段（§3.3）；
  2. 生成后做**事实回溯校验**：把 `content` 中的数字/专有名词与引用事实的 `data` 比对，无法追溯的必须标记为待确认或删除（复用 `normalizeTailoredResume` 的身份对齐思路，`src/lib/ai-service.ts:340-368, 422-448`）；
  3. `jobId` 存在时，**不得**因为 JD 要求而新增事实——只能重排、压缩、改写已有事实（照 `ai-service.ts:88, 92-96` 的硬性规则）。

**为什么 `jobId` 用弱引用**：`Job` 会被"掏空"而不是删除（`src/lib/repository.ts:819-839`），且表达产物应该在岗位消失后仍可查看。建外键会引入不必要的级联。

### 3.8 `CareerEvidence` —— 作品与证据

现有模型完全没有证据概念（`DATABASE_AUDIT.md` G5）。`ResumeContent` 里唯一类似的东西是 `logo?: string`（`src/lib/types.ts:36, 44, 53`），那是 base64/URL 字符串，无元数据、无关联。

**设计要点**：

- **`filePath` 存相对路径，不存二进制**。现有 `logo` 字段把图片塞进 JSON 是权宜之计；证据文件（PDF 证书、作品截图）体积大，必须放文件系统。Docker 部署已有 named volume（`docker-compose.yml` 的 `lujie-data:/data`），证据目录应挂到同一 volume 下。
- **`kind = DESCRIPTION`**：允许纯文字证据（如"导师评价"），避免强迫用户上传文件。
- **`CareerFactEvidence.relation`**：`proves`（证明这条事实）/ `context`（背景材料）/ `output`（这条事实的产出物）。一个 GitHub 仓库对一个项目是 `output`，对"我会写 Rust"这条技能是 `proves`。
- **隐私**：`buildAiResumeSnapshot`（`src/lib/ai/resume-snapshot.ts:1-26`）会剥离 `basics.email/phone/links`。证据里的 `url` 属于敏感信息，**必须**有画像版的裁剪函数，且默认不送 AI。

### 3.9 `CareerPreference` —— 职业偏好

现有模型完全没有偏好概念（`DATABASE_AUDIT.md` G6）。`Job.city` / `Job.source` 是**岗位属性**，不是用户偏好。

**设计要点**：

- `category` 用字符串而非 enum：偏好类型会持续增加（角色、城市、行业、公司类型、薪资、到岗时间、成长诉求……），enum 迁移成本高于字符串 + zod 校验。
- **偏好也需要确认**：`status` 复用 `CareerFieldStatus`。AI 从对话里推断出的"你想去一线城市"必须标 `AI_INFERRED` / `PENDING`，不能直接当事实用。
- **不与 `Job` 关联**：偏好是"我想要什么"，岗位是"对方要什么"，两者只在**匹配计算**时相遇，不在存储层耦合。

### 3.10 `GrowthEntry` —— 成长记录

现有模型完全没有成长轨迹（`DATABASE_AUDIT.md` G7）。`Application.stageDate` / `InterviewSession.completedAt` 是**过程时间点**，不是成长记录。

**设计要点**：

- `kind` 用字符串：`milestone` / `learning` / `feedback` / `goal` / `reflection`。
- `relatedFactId` 弱引用：一条成长记录可以关联到某段经历（"在腾讯实习后我学会了 XX"），但成长记录本身不是事实，不进 `CareerFact`。
- **`occurredAt` 用字符串**：沿用项目对日期的一贯处理（简历用原文格式字符串，`src/lib/types.ts:30-31`；`toDateInput` 只在需要时转 ISO，`src/lib/repository.ts:1206-1210`）。避免强制解析用户口述的"2024 年夏天"。

---

## 4. 关键机制设计

### 4.1 确认门禁（"未确认信息不得成为正式事实"）

**三层强制，不依赖模型听话**：

| 层 | 机制 | 参照的现有实现 |
|---|---|---|
| 1. 存储层 | `CareerFact.status` + `CareerFactField.status` 是可查询字段，`CONFIRMED` 需要显式写入 | `interview-preparation.ts:16` 的枚举语义 |
| 2. 服务层 | `commitCareerFacts()` 在事务里校验"所有必填字段已确认"，否则整批拒绝 | `createTailoredVersionForJob` 的事务 + 前置校验（`src/lib/repository.ts:568-612`） |
| 3. 读取层 | `readConfirmedFacts()` 是表达层的**唯一**数据入口，未确认字段被过滤 | `buildAiResumeSnapshot` 的裁剪入口（`src/lib/ai/resume-snapshot.ts:1-26`） |

**AI 不得自行确认**：`CareerSourceType.AI_INFERENCE` 的来源在 `commitCareerFacts` 里被硬性排除在"可确认"之外。这是"不要让 AI 未经确认修改职业事实"约束的代码级落点。

### 4.2 去重与冲突检测

现有项目已经有三种判重范式：

| 现有实现 | 位置 | 可复用性 |
|---|---|---|
| `factIdentity(...parts)` 用 `\u0000` 拼接归一化字段 | `src/lib/ai-service.ts:446-448` | ✅ 直接复用为 `identityKey` 算法 |
| `jobIdentity` + `normalizeSearchText` | `src/lib/agent/application-tools.ts:245-251` | ✅ 归一化规则可参考 |
| `normalizeCompanyIdentity`（去后缀、去地区括号） | `src/lib/career-library.ts:312-321` | ✅ 公司名归一化直接复用 |
| `createJob` 的应用层判重（命中多条报错要求消歧） | `src/lib/repository.ts:633-644` | ✅ **判重策略直接照抄** |

**设计**：

```ts
// 伪代码，说明机制，不是最终实现
function careerFactIdentity(kind, data) {
  switch (kind) {
    case "EDUCATION": return factIdentity(data.school, data.degree, data.major, data.start, data.end);
    case "WORK":
    case "INTERNSHIP": return factIdentity(data.company, data.role, data.start, data.end);
    case "PROJECT": return factIdentity(data.name, data.role);
    case "COMPETITION": return factIdentity(data.name, data.organizer, data.date);
    case "AWARD": return factIdentity(data.name, data.issuer, data.date);
    case "SKILL": return factIdentity(data.name);
  }
}
```

**为什么不建 DB unique 约束**：软删除的存在会让 unique 约束在"删了又建"时冲突。`createJob` 的做法（`findMany` → 命中 1 条复用、命中多条报错）更合适，且已经在项目里验证过。

**冲突检测**（Storyteller 采集时必须做）：

| 冲突类型 | 判定 | 处理 |
|---|---|---|
| 完全重复 | `identityKey` 相同且关键字段一致 | 提示"已有这条经历"，引导补充而非新建 |
| 身份相同但内容不同 | `identityKey` 相同，字段有差异 | 标 `DISPUTED`，展示差异让用户选 |
| 时间线重叠 | 同 kind 的 `startDate`/`endDate` 区间重叠（WORK/INTERNSHIP/EDUCATION） | 提示可能矛盾，不阻塞（兼职/重叠实习是常见的） |
| 数字矛盾 | 同一条事实的同一字段在不同来源里数值不同 | 标 `PENDING`，展示两个来源的 `quote` |

时间线冲突检测**只提示不阻塞**——这是刻意的：真实求职场景里"两份实习时间重叠""本科与交换项目时间重叠"很常见，强制唯一会误伤。

### 4.3 弱引用 vs 外键

| 关系 | 用外键 | 用弱引用 | 理由 |
|---|---|---|---|
| `CareerFact` → `CareerProfile` | ✅ Cascade | | 画像删除时事实应一起消失 |
| `CareerFactField` → `CareerFact` | ✅ Cascade | | 字段状态属于事实 |
| `CareerFactSource` → `CareerFact` | ✅ Cascade | | 来源属于事实 |
| `CareerFactVersion` → `CareerFact` | ✅ Cascade | | 版本历史属于事实 |
| `CareerFactEvidence` → 两侧 | ✅ Cascade | | 关联表 |
| `CareerFactSource.refId` → 源实体 | | ✅ | 源被删时保留溯源（照 `TrashSnapshot`，`prisma/schema.prisma:170-171`） |
| `ResumeFactLink` → `ResumeVersion` | ✅ Cascade | | 简历硬删时链接一起删（软删时链接保留，见下） |
| `CareerExpression.jobId` → `Job` | | ✅ | 岗位会被"掏空"而非删除（`src/lib/repository.ts:819-839`） |
| `GrowthEntry.relatedFactId` → `CareerFact` | | ✅ | 成长记录不应因事实撤回而消失 |

**`ResumeFactLink` 与软删除的交互**：`ResumeVersion` 是软删除的（在 `trashModels` 里，`src/lib/db.ts:19`）。`onDelete: Cascade` 只在**硬删**（`purge`，`src/lib/trash.ts:102-111`）时生效；软删时链接会保留，查询时需 join 过滤 `resumeVersion.deletedAt = null`。**必须在 repository 层显式处理**，不能依赖外键。

### 4.4 幂等写入（C7）

现有 Agent 写工具无幂等键，靠 `markUnfinishedApprovals` 兜底（`src/lib/agent/message-context.ts:52-62`，注释明确承认需要事务回执）。

**设计**：`CareerStoryDraft`（见 STORYTELLER 设计）带 `idempotencyKey`，`commitCareerFacts(draftId, idempotencyKey)` 在事务里：

1. 先查是否已有同 `idempotencyKey` 的提交记录 → 有则直接返回上次结果（**不重复写**）；
2. 校验所有字段确认状态；
3. 写 `CareerFact` + `CareerFactField` + `CareerFactSource` + `CareerFactVersion`；
4. 标记草稿为 `COMMITTED`。

这解决了"审批已批准但结果未知时重放"的问题——比 `markUnfinishedApprovals` 的"标记为 output-error 让用户人工核对"更进一步。

### 4.5 软删除与回收站接入（C2）

若画像事实要进回收站，**必须**同步改四处：

| 位置 | 改动 |
|---|---|
| `src/lib/db.ts:19` | `trashModels` 加 `"CareerFact"`（以及需要软删的其他画像表） |
| `src/lib/trash.ts:4` | `trashKinds` 加 `"careerFact"` |
| `src/lib/trash.ts:9-13` | `Delegate` 类型已通用，无需改 |
| `src/lib/trash.ts:51` | `listTrash` 的 select 分支加 `careerFact` 的名称字段（`title`） |

**风险**：`restoreAllTrash`（`src/lib/trash.ts:67-75`）会遍历所有 kind 恢复，新增 kind 会扩大它的影响面。且 `purge` 对 `interviewSession` 有特殊保护（`:104-109`），画像表若有类似的"子记录未恢复"语义，也需要对应保护。

**建议**：第一阶段**先不进回收站**，只用 `deletedAt` + 显式查询过滤（不进 `trashModels`），避免在画像功能未稳定时改动回收站这个全局机制。等画像稳定后再作为独立迁移接入。这一点与"渐进式迁移"约束一致。

### 4.6 索引与查询模式（C4）

`getAppData()` 是全量加载 + 内存过滤（`src/lib/repository.ts:310-384`；`src/lib/agent/application-tools.ts:70` 有自认注释）。画像数据**必须**走独立 API + 分页。

必需的查询模式与索引：

| 查询 | 索引 |
|---|---|
| 列出某类型的事实（按状态） | `@@index([profileId, kind, status])` |
| "待确认项"列表（跨类型） | `@@index([profileId, status, updatedAt])` + `CareerFactField.@@index([status, updatedAt])` |
| 去重判重 | `@@index([identityKey])` |
| 软删除过滤 | `@@index([deletedAt])`（现有表都没建，新表补上） |
| 某份简历引用了哪些事实 | `ResumeFactLink.@@unique([resumeVersionId, factId, section])` 的前缀 |
| 某条事实被哪些简历引用 | `ResumeFactLink.@@index([factId])` |
| 某条事实的版本历史 | `CareerFactVersion.@@unique([factId, version])` |
| 某条事实的来源 | `CareerFactSource.@@index([factId])` |

**分页约定**：照 `searchApplicationContext` / `getResumeContext` 的 `offset` + `limit`（上限 20）+ `total` + `hasMore` 返回形状（`src/lib/agent/application-tools.ts:105-110, 160-165`）——保持 Agent 工具与 API 的一致性。

---

## 5. 与现有 `ResumeContent` 的双向关系

### 5.1 事实 → 简历（正向，用于"从画像生成简历"）

```
CareerFact (CONFIRMED)
   ↓ readConfirmedFacts()
   ↓ 适配为 ResumeContent 片段
   ↓ AI 生成表达（受事实边界约束）
ResumeFactLink.expression
   ↓ 写入
ResumeVersion.content
```

适配函数（设计稿）：

```ts
// 伪代码
function factToResumeItem(fact: CareerFact): ResumeContent["experiences"][number] {
  // 字段直映射（§3.2 刻意对齐了命名）
  return {
    company: fact.data.company,
    role: fact.data.role,
    start: fact.data.start,
    end: fact.data.end,
    highlights: fact.data.highlights,   // 未经表达改写时
  };
}
```

**必须复用的现有能力**：
- `normalizeTailoredResume` 的身份对齐（`src/lib/ai-service.ts:340-368, 422-448`）——保证 AI 改写后条目数量与身份不变；
- `buildTailoredResumeVersion` 的关键词重排（`src/lib/resume-versioning.ts:15-41, 58-72`）；
- `buildAiResumeSnapshot` 的隐私裁剪（`src/lib/ai/resume-snapshot.ts:1-26`）——需要扩展为画像版。

### 5.2 简历 → 事实（反向，用于"从现有简历导入画像"）

这是 `MIGRATION_PLAN.md` 阶段 2 的核心，也是 Storyteller 的初始数据来源。

```
ResumeVersion.content (选定一份基础简历)
   ↓ 逐条拆解
CareerFact (status = PENDING)
   + CareerFactSource (type = RESUME_IMPORT, refId = version.id, quote = 原文)
   + CareerFactField (status = PENDING, 每个字段一条)
   ↓ 用户逐条确认
CareerFact (status = CONFIRMED)
```

**关键设计**：导入**不自动确认**。所有导入的事实都是 `PENDING`，必须经用户确认。理由：

1. 现有简历的 `highlights` 可能已经被 AI 改写过（`DATABASE_AUDIT.md` §4.2），不是用户原话；
2. 简历是"为某个岗位优化过的表达"，可能压缩了真实经历；
3. 需求明确要求"未确认信息不得成为正式职业事实"。

**导入时的 `quote`**：必须存简历原文（`highlights` 的原始字符串），这样用户在确认时能看到"这条是从简历第 X 条 bullet 来的"。

### 5.3 现有简历完全不受影响

| 现有功能 | 是否受影响 | 说明 |
|---|---|---|
| 简历编辑器（zustand + JadeAI 适配） | ❌ 否 | `src/stores/resume-store.ts`、`src/lib/resume-adapter.ts` 完全不感知画像 |
| 简历导出/预览 | ❌ 否 | `ResumeVersion.content` 结构不变 |
| JD 匹配优化 | ❌ 否 | `tailorResumeWithAI` 继续从 `ResumeVersion.content` 读 |
| 面试快照 | ❌ 否 | `InterviewSession.context.resume` 继续存简历快照（C8） |
| 求职资料库 | ❌ 否 | `buildCareerArtifacts`（`src/lib/career-library.ts:99-234`）不感知画像 |
| 回收站 | ⚠️ 后续 | 第一阶段不接入（§4.5） |
| `getAppData()` / `initialData` | ❌ 否 | 画像走独立 API（C4） |

**唯一新增的耦合点**：`ResumeFactLink` 表引用 `ResumeVersion.id`。这不影响任何现有读写路径，只在画像 UI 查询时被 join。

---

## 6. UI 改造评估

需求第 7 条要求评估是否需要「我的职业故事 / 职业画像 / 经历详情与证据 / 职业表达工作台」，以及能否复用现有简历/岗位/面试功能。

### 6.1 结论

| 界面 | 是否需要 | 理由 | 复用现有 |
|---|---|---|---|
| **我的职业故事** | ✅ 需要 | Storyteller 的入口。当前 Agent 助手是浮层（`src/components/agent/agent-assistant.tsx:70`），不适合"长对话采集 + 逐字段确认"这种重交互 | 复用 `AgentAssistant` 的 `useChat` + 审批卡机制（`:578-604, 1046-1193`），但需要**独立页面**而非浮层 |
| **职业画像** | ✅ 需要 | 画像总览（各类型事实、待确认项、完整度）。现有 dashboard 是求职进度看板（`src/components/dashboard/dashboard-workspace.tsx`），语义不同 | 复用列表/卡片/筛选的现有组件风格 |
| **经历详情与证据** | ✅ 需要 | 单条事实的字段级确认、来源溯源、版本历史、证据附件。**现有代码完全没有对应物** | 无可复用；需新建 |
| **职业表达工作台** | ✅ 需要 | 生成简历段落/面试自我介绍/社交简介/LinkedIn/作品集介绍，并高亮溯源 | 部分复用：`resume-workbench` 的编辑体验、`resume-review.ts` 的差异展示（`src/lib/resume-review.ts:37-88`）、`interview-preparation-export.ts` 的导出 |
| 现有简历功能 | ✅ 保留 | 不改 | 完全保留 |
| 现有岗位/投递功能 | ✅ 保留 | 不改 | 完全保留 |
| 现有面试功能 | ✅ 保留 | 不改 | 完全保留 |

### 6.2 路由与导航接入（低成本）

现有路由体系非常轻（`src/lib/navigation.ts:1-13`）：

```ts
export type NavKey = "dashboard" | "campus" | "resume" | "match" | "pipeline"
                   | "interview" | "library" | "settings" | "trash";
```

新增只需：

1. `NavKey` 加 `"story" | "profile" | "expression"`；
2. `NAV_PATHS` 加对应路径（`:3-13`）；
3. `navKeyFromPathname` 加子路径归并（照 `:23-24` 的 `/resume/`、`/library/` 处理）；
4. `src/app/[view]/page.tsx`（`:9-19`）加视图分支——**但不能**把画像数据塞进 `initialData`（C4），画像页应该是自己的 server component + 独立 fetch；
5. `src/components/app/careerkit-app.tsx` 加视图分支（`:152-181` 的 state 模式）。

**深链**：`/profile/facts/[id]` 这种详情页可以照 `src/app/library/[[...detail]]/page.tsx` 的 catch-all 模式。

### 6.3 必须新建的组件（现有代码无对应物）

| 组件 | 职责 | 为什么现有组件不够 |
|---|---|---|
| `FactFieldConfirmList` | 逐字段确认/修改/拒绝 | 现有审批卡是整单二元（`agent-assistant.tsx:1149-1167`），且 `truncateApprovalText` 只显示 180 字符（`:1263-1266`） |
| `FactSourceTrace` | 展示来源类型 + 原文摘录 + 跳转 | 现有 `resume-review.ts` 只做前后差异（`:37-88`），不做溯源 |
| `FactVersionHistory` | 版本列表 + 差异 + 恢复 | 现有简历**无版本历史**（`DATABASE_AUDIT.md` G4） |
| `FactEvidencePanel` | 证据上传/关联/预览 | 现有无证据概念（G5） |
| `ExpressionTraceView` | 表达文本高亮溯源到事实 | 全新 |
| `ProfileCompleteness` | 画像完整度提示 | 现有 `first-use-tour.ts:22-45` 只做新手引导 |

### 6.4 可以直接复用的现有组件/机制

| 复用对象 | 用途 | 依据 |
|---|---|---|
| `useChat` + `DefaultChatTransport` + `sendAutomaticallyWhen` | Storyteller 对话 | `agent-assistant.tsx:571-604` |
| 审批卡 UI 形状（琥珀色边框 + `dl` 明细 + 确认/取消） | 草稿确认的视觉一致性 | `:1079-1093, 1152-1166` |
| 配置卡模式（无 `execute` 的工具 + `addToolOutput`） | "选择参数"类交互 | `:694-727`；`career-agent.ts:123-128, 140-145` |
| `SpeechTextarea` | 口述输入 | `:791-808` |
| `resume-review.ts` 的差异模型 | 表达改写的前后对比 | `src/lib/resume-review.ts:27-35, 37-88` |
| 资料库的树形导航 | 画像的分类浏览 | `src/lib/career-library.ts:323-355` |
| 回收站 UI | 未来接入画像删除 | `src/components/app/trash-view.tsx` |

---

## 7. 分层与代码组织（建议）

照现有 `interview-service.ts` + `interview-runtime.ts` 的依赖注入范式（`src/lib/interview-service.ts:58-131`；`src/lib/interview-runtime.ts:8-32`）——**这是项目内唯一干净的领域服务范式**，`CURRENT_ARCHITECTURE.md` §5 已指出。

```
src/lib/career/
├── profile-service.ts       纯领域逻辑 + 依赖注入（不直接 import prisma / AI）
├── profile-runtime.ts       装配 repository + AI 任务
├── profile-repository.ts    Prisma 出入口（唯一）
├── fact-schema.ts           careerFactDataSchema（zod discriminated union）
├── fact-identity.ts         identityKey / 去重 / 冲突检测
├── commit.ts                确认门禁 + 幂等提交
├── expression.ts            表达生成（只读 CONFIRMED 字段）
├── expression-trace.ts      事实回溯校验
├── snapshot.ts              画像版隐私裁剪（扩展 buildAiResumeSnapshot）
└── import-from-resume.ts    简历 → 事实（阶段 2）

src/app/api/career/
├── profile/route.ts                    GET 画像总览（分页）
├── facts/route.ts                      GET 列表 / POST 手工新建
├── facts/[id]/route.ts                 GET 详情 / PATCH 字段 / DELETE
├── facts/[id]/versions/route.ts        GET 版本 / POST 恢复
├── facts/[id]/sources/route.ts         GET 来源
├── evidences/route.ts                  GET / POST
├── preferences/route.ts                GET / POST
├── growth/route.ts                     GET / POST
├── expressions/route.ts                GET / POST 生成
└── drafts/...                          Storyteller 草稿（见 STORYTELLER 设计）
```

**API 约定**（照现有统一模式，`CURRENT_ARCHITECTURE.md` §3）：
1. zod schema 就地声明；
2. `parseJsonRequest(request, schema)` 统一 400（`src/lib/api-request.ts:9-21`）；
3. Route 只编排，调 `src/lib/career/*`；
4. 语义化状态码（404 找不到 / 409 冲突 / 422 校验失败 / 503 AI 不可用）。

---

## 8. 设计决策与取舍记录

| # | 决策 | 备选 | 取舍理由 |
|---|---|---|---|
| D1 | `CareerFact.data` 用判别联合 Json | 每 kind 一张表 | 与项目现有 zod+Json 风格一致；新增类型零迁移；五类关系（来源/确认/版本/证据/引用）对所有 kind 通用 |
| D2 | 字段级确认用独立表 | `data` 里嵌 `__status` 映射 | 需要可查询的"待确认项"列表；Json 内嵌无法高效索引 |
| D3 | `ResumeFactLink` 持有表达快照 | 直接在 `ResumeContent` 里存 factId | C1：不能改 `ResumeContent` 结构（20+ 模块依赖） |
| D4 | 事实变更**不**自动同步到简历 | 自动同步 | 自动同步会覆盖用户在简历里做的个性化表达，等于变相反向覆盖（R5-a） |
| D5 | 导入的事实默认 `PENDING` | 导入即 `CONFIRMED` | 简历的 `highlights` 可能已被 AI 改写（`DATABASE_AUDIT.md` §4.2） |
| D6 | 弱引用（`refId` / `jobId` / `relatedFactId`） | 全部建外键 | 源实体被删时保留溯源；照 `TrashSnapshot` 先例（`prisma/schema.prisma:170-171`） |
| D7 | 第一阶段不进回收站 | 一次做全 | 避免在画像未稳定时改动全局回收站机制（§4.5） |
| D8 | 单例 `CareerProfile` + 预留 `profileId` | 引入 `User` | 不引入多用户（C6）；未来扩展只需改 id 来源 |
| D9 | `transferable` / `gap` **不**进事实层 | 复用 `evidenceStateSchema` 全部五态 | 它们是"简历相对 JD 的呈现状态"，属表达层；混入会退化回"为岗位定制的简历" |
| D10 | 日期用字符串 | `DateTime` | 沿用项目对原文日期的处理（`src/lib/types.ts:30-31`；`src/lib/repository.ts:1206-1210`）；避免强制解析"2024 年夏天" |
| D11 | 时间线冲突只提示不阻塞 | 强制唯一 | 真实场景里重叠实习/交换项目很常见，强制唯一会误伤 |
| D12 | 证据文件存路径不存二进制 | 存 base64 | 现有 `logo` 塞 JSON 是权宜之计（`src/lib/types.ts:36`）；证据体积大，必须走文件系统 |
| D13 | 画像走独立 API，不进 `initialData` | 塞进 `getAppData()` | C4：`getAppData` 已全量加载 + 内存过滤（`src/lib/repository.ts:310-384`） |
| D14 | 写入自带幂等键 | 沿用 `markUnfinishedApprovals` 兜底 | C7：现有机制只标记错误让用户人工核对（`src/lib/agent/message-context.ts:59-61`），画像写入需要更强保证 |

---

## 9. 与需求清单的对应校验

| 需求项 | 设计落点 |
|---|---|
| 教育经历 | `CareerFact(kind=EDUCATION)` §3.2 |
| 工作与实习经历 | `CareerFact(kind=WORK|INTERNSHIP)` §3.2 |
| 项目经历 | `CareerFact(kind=PROJECT)` §3.2 |
| 比赛和获奖 | `CareerFact(kind=COMPETITION|AWARD)` §3.2 |
| 技能 | `CareerFact(kind=SKILL)` §3.2 |
| 作品和证据 | `CareerEvidence` + `CareerFactEvidence` §3.8 |
| 职业偏好 | `CareerPreference` §3.9 |
| 成长记录 | `GrowthEntry` §3.10 |
| 用户确认状态 | `CareerFact.status` + `CareerFactField.status` §3.3、§4.1 |
| 事实来源 | `CareerFactSource` §3.4 |
| 经历版本 | `CareerFactVersion` §3.5 |
| **一段经历被多份简历引用** | `ResumeFactLink`（`@@unique([resumeVersionId, factId, section])` 允许多对多）§3.6 |
| **编辑简历不得覆盖原始职业事实** | R5-a/b/c 三条硬规则 §3.6 |
| 未确认信息不得成为正式事实 | §4.1 三层门禁 + `AI_INFERENCE` 不可确认 |
| 不得编造数字或成果 | `CareerFactSource.quote` 必填 + `expression-trace.ts` 回溯校验 §3.4、§3.7 |
| 支持后续补充/修订/撤回 | `CareerFactVersion.changeReason` 枚举 + `REVOKED` 状态 §3.5 |
