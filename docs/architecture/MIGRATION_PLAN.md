# MIGRATION_PLAN — 渐进式改造计划

> 基线：`Chozzc/Lujie-Careerkit` v0.5.0，commit `5e8ff81`。
> 本文是**改造计划**，不是已执行记录。所有 `文件:行号` 引用指向基线源码。
> 前置阅读：`CURRENT_ARCHITECTURE.md`、`DATABASE_AUDIT.md`、`AGENT_AUDIT.md`、`CAREER_PROFILE_DESIGN.md`、`CAREER_STORYTELLER_DESIGN.md`。
> **本文档只提交计划，尚未改动任何源码。**

---

## 0. 计划总览

### 0.1 分期原则

| 原则 | 说明 |
|---|---|
| **每期可独立上线** | 任何一期中断或回滚，不影响前面已上线的功能 |
| **只增不改** | 前三期只新增表、新增文件、新增 API；不改现有表的列、不改现有函数签名 |
| **先读后写** | 先做只读能力（查画像），再做写入（提交事实），最后做破坏性操作（撤回） |
| **先人工后 AI** | 先做手工录入 + 简历导入，再做 AI 抽取；先做 UI 确认，再接 Agent 工具 |
| **不破坏现有数据** | 简历/岗位/投递/面试的读写路径在前四期完全不动 |

### 0.2 分期一览

| 期 | 名称 | 核心产出 | 风险 | 是否改现有表 |
|---|---|---|---|---|
| P0 | 安全网 | 备份、回归基线、特性开关 | 低 | 否 |
| P1 | 画像数据层（只增表） | 9 张新表 + repository + 只读 API | 低 | **否** |
| P2 | 画像只读 UI + 简历导入 | 职业画像页、经历详情、手工录入、简历反向导入（全 `PENDING`） | 低 | 否 |
| P3 | Storyteller 草稿与确认 | 草稿表、抽取任务、去重/冲突、逐字段确认 UI、幂等提交 | 中 | 否 |
| P4 | Agent 工具接入 | 5 个新工具 + `prepareStep` 扩展 + `message-context` 新增一条迁移 | 中高 | 否（改 Agent 代码） |
| P5 | 职业表达层 | 表达生成 + 事实回溯校验 + 溯源高亮 | 中 | 否 |
| P6 | 简历引用与生成 | `ResumeFactLink` 落地、从画像生成简历段落 | 中高 | 否 |
| P7 | 回收站接入（可选） | 画像事实进回收站 | 中 | 改 `src/lib/db.ts` / `trash.ts` |

**P0–P3 不触碰任何现有业务逻辑**，可以完整回滚（删表即可）。P4 起开始修改 Agent 代码，需要回归测试。

---

## 1. P0 — 安全网

### 1.1 目标

在任何改动前建立可回滚基线。

### 1.2 动作

| # | 动作 | 依据 / 说明 |
|---|---|---|
| 0.1 | 备份生产数据库 | 部署形态是 Docker named volume（`docker-compose.yml` 的 `lujie-data:/data`），`DATABASE_URL=file:/data/dev.db`。备份方式：`docker run --rm -v lujie-data:/data -v $(pwd):/backup alpine tar czf /backup/dev.db.$(date +%F).tgz /data` |
| 0.2 | 记录基线 commit 与 schema 快照 | `prisma/schema.prisma`（176 行，9 模型）存档 |
| 0.3 | 跑通现有测试作为回归基线 | `npm test`（vitest，77 个测试文件，`vitest.config.ts`） |
| 0.4 | 手工回归清单 | 简历编辑/保存、JD 定制、通用优化、投递卡片、模拟面试、面试准备、资料库、回收站、Agent 6 个写工具 |
| 0.5 | 建立特性开关约定 | 画像相关 API 与 UI 全部挂在 `CAREER_PROFILE_ENABLED`（默认 `false`），关闭时不注册路由、不渲染导航 |

### 1.3 验收

- 备份文件可解压且包含 `dev.db`；
- `npm test` 全绿，记录基线通过数；
- 手工回归清单全部通过。

### 1.4 回滚

无需回滚（本阶段无改动）。

---

## 2. P1 — 画像数据层（只增表）

### 2.1 目标

落地 `CAREER_PROFILE_DESIGN.md` §2 的表结构，**不改任何现有表的列**。

### 2.2 新增表

`CareerProfile` / `CareerFact` / `CareerFactField` / `CareerFactSource` / `CareerFactVersion` / `CareerEvidence` / `CareerFactEvidence` / `CareerPreference` / `GrowthEntry`。

**注意**：`ResumeFactLink` / `CareerExpression` / `CareerExpressionFactRef` / `CareerStoryDraft` 留到对应期次（P6 / P5 / P3），避免一次性建 13 张表。

### 2.3 迁移文件

新建 `prisma/migrations/<timestamp>_add_career_profile/migration.sql`，**全部是 `CREATE TABLE` + `CREATE INDEX`**，不含 `ALTER TABLE` 现有表。

**必须遵守**：

| 约束 | 依据 |
|---|---|
| 迁移幂等、向前兼容 | `scripts/migrate.mjs` 在 `prestart`/`predev` 自动执行（`package.json:7, 17`），`migrate deploy` 在 `:55` |
| 不触发 `migrate.mjs` 的前置探测分支 | 前置逻辑只在 `Resume` 表存在 `content` 列时执行（`scripts/migrate.mjs:21-22`），新增表不会命中 |
| 不用 `CREATE TABLE "new_X"` + `RENAME` 模式 | 那是 SQLite 改列的无奈之举（`20260815180000_align_redesigned_schema`）；新增表直接 `CREATE TABLE` |
| 显式建 `deletedAt` 索引 | 现有表都没建（`DATABASE_AUDIT.md` §1.1），新表补上 |

**参考的现有迁移写法**：`20260819150000_add_agent_threads`（纯 `CREATE TABLE` + `CREATE INDEX`，无数据回填）——最接近本期的形态。

### 2.4 新增代码

```
src/lib/career/
├── fact-schema.ts          careerFactDataSchema（zod discriminated union）
├── fact-identity.ts        identityKey / 去重 / 冲突检测
├── profile-repository.ts   Prisma 出入口（唯一）
└── profile-service.ts      纯领域逻辑 + 依赖注入（照 interview-service.ts:58-131）

src/app/api/career/
├── profile/route.ts        GET 画像总览（分页）
├── facts/route.ts          GET 列表 / POST 手工新建
└── facts/[id]/route.ts     GET 详情 / PATCH 字段 / DELETE
```

**必须遵守**：

| 约束 | 依据 |
|---|---|
| 画像数据**不**进 `getAppData()` / `initialData` | `src/lib/repository.ts:310-384` 已全量加载；`src/lib/agent/application-tools.ts:70` 有自认注释 |
| API 用 `parseJsonRequest(request, schema)` 统一 400 | `src/lib/api-request.ts:9-21` |
| 分页形状照 `searchApplicationContext` | `src/lib/agent/application-tools.ts:105-110`（`total` / `offset` / `hasMore` / `records`） |
| repository 是唯一 Prisma 出入口 | 照 `src/lib/repository.ts` 的定位 |
| **P1 阶段新表不进 `trashModels`** | 避免在画像未稳定时改动全局回收站（`src/lib/db.ts:19`；`src/lib/trash.ts:4, 51`）。P1 用显式 `deletedAt: null` 过滤 |

### 2.5 软删除处理（P1 的临时方案）

因为不进 `trashModels`，`src/lib/db.ts:21-28` 的 `$extends` **不会**给新表自动注入 `deletedAt: null`。所以：

- `profile-repository.ts` 里**每一次**查询都显式写 `deletedAt: null`；
- 加一个单元测试专门验证"软删后查不到"；
- 迁移注释里写明"P7 接入 `trashModels` 后可移除显式过滤"。

**风险**：如果忘记写显式过滤，软删的数据会重新出现。测试必须覆盖。

### 2.6 验收

| # | 验收项 |
|---|---|
| 1 | `npm run build` 通过 |
| 2 | `npx prisma migrate deploy` 在旧库上成功，且现有表结构零变化（对比 `sqlite_master` 快照） |
| 3 | `npm test` 全绿（现有 77 个测试文件无回归） |
| 4 | 新增测试：schema 往返、identityKey 稳定性、软删过滤、字段状态迁移白名单 |
| 5 | 手工回归：简历/岗位/投递/面试/资料库/回收站/Agent 全部正常 |
| 6 | 画像 API 在开关关闭时返回 404 |

### 2.7 回滚

```sql
DROP TABLE IF EXISTS "CareerFactEvidence";
DROP TABLE IF EXISTS "CareerEvidence";
DROP TABLE IF EXISTS "CareerFactVersion";
DROP TABLE IF EXISTS "CareerFactSource";
DROP TABLE IF EXISTS "CareerFactField";
DROP TABLE IF EXISTS "CareerFact";
DROP TABLE IF EXISTS "CareerPreference";
DROP TABLE IF EXISTS "GrowthEntry";
DROP TABLE IF EXISTS "CareerProfile";
```

**注意**：Prisma 的 `_prisma_migrations` 表里会留下该迁移记录。若要彻底回滚，需要 `prisma migrate resolve --rolled-back <migration>`。更安全的做法是**保留迁移记录、只删表**，下次 deploy 会认为该迁移已应用——所以回滚后不要再用同一迁移名。

**最安全的回滚**：从 P0 的备份恢复整个 `dev.db`。

---

## 3. P2 — 画像只读 UI + 简历导入

### 3.1 目标

让用户能**看到**画像、**手工录入**事实，并从现有简历**反向导入**（全部 `PENDING`）。

### 3.2 新增 UI

| 界面 | 路由 | 说明 |
|---|---|---|
| 职业画像总览 | `/profile` | 各类型事实列表、待确认项汇总、完整度 |
| 经历详情与证据 | `/profile/facts/[id]` | 字段级状态、来源溯源、版本历史、证据附件 |
| 手工录入 | `/profile/facts/new` | 表单（`MANUAL_ENTRY` 来源，`quote` 可空） |

**路由接入**（低成本，照 `src/lib/navigation.ts:1-13`）：

1. `NavKey` 加 `"profile"`；
2. `NAV_PATHS` 加 `profile: "/profile"`；
3. `navKeyFromPathname` 加 `/profile/` 子路径归并（照 `:23-24`）；
4. `src/app/[view]/page.tsx`（`:9-19`）**不能**把画像塞进 `initialData`——画像页需要独立的 server component 或客户端 fetch；
5. `src/components/app/careerkit-app.tsx` 加视图分支（照 `:152-181` 的 state 模式）；
6. 首次引导可加一步（`src/lib/first-use-tour.ts:5-15` 的 `FirstUseTourStepId`）。

**深链模式**：照 `src/app/library/[[...detail]]/page.tsx:12-34` 的 catch-all + `parseCareerLibraryTarget` 校验（`:357-366`）。

### 3.3 简历反向导入

新增 `src/lib/career/import-from-resume.ts`：

```
选定一份 ResumeVersion
   ↓ 逐条拆解（education / experiences / internships / projects / skills / awards）
CareerFact (status = PENDING)
   + CareerFactSource (type = RESUME_IMPORT, refType = "resumeVersion", refId = version.id, quote = 原文)
   + CareerFactField (status = PENDING, 每个字段一条)
```

**必须遵守**：

| 约束 | 依据 |
|---|---|
| **导入不自动确认**，全部 `PENDING` | 简历的 `highlights` 可能已被 AI 改写（`src/lib/ai-service.ts:340-368, 450-456`）；`DATABASE_AUDIT.md` §4.2 |
| `quote` 必须存简历原文 | 追溯依据；对应 `.agents/skills/resume-improvement/SKILL.md:86` |
| 字段命名直映射，不做语义转换 | `CAREER_PROFILE_DESIGN.md` §3.2 刻意对齐了 `ResumeContent` 字段（`src/lib/types.ts:24-54`） |
| `awards`（`string[]`）→ 多条 `AWARD` 事实 | `src/lib/types.ts:56` 是纯字符串数组，无结构 |
| `skills`（`string[]`）→ 多条 `SKILL` 事实 | `src/lib/types.ts:55` 同上 |
| `customSections` 暂不导入 | 自由文本（`src/lib/types.ts:57-60`），语义不确定；留给 Storyteller 处理 |
| 导入是**只读**简历，不改 `ResumeVersion.content` | 硬约束 C1 |
| 导入用事务，失败整体回滚 | 照 `createTailoredVersionForJob`（`src/lib/repository.ts:568-612`） |

**选择哪份简历**：照 `getTailoringSource` 的逻辑（`src/lib/repository.ts:540-549`）——优先用用户指定的 `resumeVersionId`，否则取 `jobId: null` 且最近更新的版本。

### 3.4 验收

| # | 验收项 |
|---|---|
| 1 | 导入后所有事实与字段都是 `PENDING`，无一 `CONFIRMED` |
| 2 | 每条 `RESUME_IMPORT` 来源都有非空 `quote`，且与简历原文逐字一致 |
| 3 | 重复导入同一份简历不产生重复事实（`identityKey` 判重生效） |
| 4 | 导入不修改 `ResumeVersion.content`（对比导入前后 JSON） |
| 5 | 手工录入的事实来源标 `MANUAL_ENTRY`，字段可标 `USER_EDITED` |
| 6 | 画像页在开关关闭时不渲染 |
| 7 | 现有功能零回归 |

### 3.5 回滚

删 `src/lib/career/import-from-resume.ts` + 画像 UI 组件 + 导航项；数据用 P1 的 DROP 语句清理。

---

## 4. P3 — Storyteller 草稿与确认

### 4.1 目标

实现"抽取 → 去重/冲突 → 追问 → 草稿 → 逐字段确认 → 幂等提交"的完整链路，**先不接 Agent**（纯 UI + API）。

### 4.2 新增表

`CareerStoryDraft`（`CAREER_STORYTELLER_DESIGN.md` §3.2）。

### 4.3 新增代码

```
src/lib/career/
├── draft-schema.ts          DraftItem / DraftField / Conflict zod
├── extraction-task.ts       runAiObjectTask 封装
├── extraction-prompt.ts     抽取硬性规则（8 条）
├── missing-fields.ts        必填字段表 + 缺口分析
├── dedupe.ts                identityKey / 去重 / 冲突检测
├── commit.ts                确认门禁 + 幂等提交
└── snapshot.ts              画像版隐私裁剪

src/app/api/career/drafts/
├── route.ts                 POST 创建草稿 / GET 列表
├── [id]/route.ts            GET 详情 / PATCH 字段状态 / DELETE 放弃
└── [id]/commit/route.ts     POST 幂等提交

src/components/story/
├── story-workspace.tsx      对话/表单采集入口
├── draft-review.tsx         逐字段确认（照 resume-optimization-result.tsx:93-130）
├── fact-field-row.tsx       字段行 + 状态徽标 + quote
├── conflict-compare.tsx     冲突并排对比
└── missing-fields-panel.tsx 追问面板
```

### 4.4 关键实现约束

| # | 约束 | 依据 |
|---|---|---|
| 1 | 抽取用 `runAiObjectTask`，**不用 `generateObject`** | `src/lib/ai/tasks.ts:88-113`（`generateText` + JSON Schema 提示 + `parseAiJsonResponse`） |
| 2 | 抽取 fallback 为**零草稿**，不用规则版硬凑 | 规则解析无法给每个字段标 `quote`，等于制造无来源事实 |
| 3 | 提交路径要求 `source === "ai"` | `src/lib/agent/workflow-tools.ts:97, 133, 175` |
| 4 | 每个抽取字段必须有非空 `quote` | `CAREER_STORYTELLER_DESIGN.md` T5 |
| 5 | `AI_INFERENCE` 来源**不得**把字段置为 `CONFIRMED` | `CAREER_PROFILE_DESIGN.md` §4.1 |
| 6 | 提交要求所有必填字段 ∈ `{confirmed, user-edited}` | 同上 |
| 7 | 提交带幂等键，重复提交返回上次结果 | `src/lib/agent/message-context.ts:59-61` 已承认缺少事务回执 |
| 8 | 提交在单事务内完成 | 照 `src/lib/repository.ts:568-612` |
| 9 | 事实更新用 `updatedAt` 乐观锁，冲突 → 409 | 照 `src/lib/agent/thread-store.ts:63-68`；`src/app/api/agent/chat/route.ts:91` |
| 10 | 去重/冲突在**服务端**做，不让模型判断 | 模型无法可靠访问数据库 |
| 11 | 追问一次问完 | `.agents/skills/resume-improvement/SKILL.md:39` |
| 12 | `highlights` 全部可选 | 强制会诱导编造；`src/lib/ai-service.ts:450-456` 允许空 |
| 13 | 时间线冲突只提示不阻塞 | `CAREER_PROFILE_DESIGN.md` D11 |

### 4.5 确认 UI 的复用与新建

**复用**：
- 逐条勾选 + 可编辑模式：`buildResumeReviewChanges` / `applyResumeReviewChanges`（`src/lib/resume-review.ts:37-130`）+ `ResumeOptimizationResult` 的 `acceptedIds` / `editedValues`（`src/components/resume/resume-optimization-result.tsx:93-130`）；
- 空值校验：`hasBlankAcceptedChange` 阻止保存（`:109-112`）；
- 琥珀色审批卡视觉：`src/components/agent/agent-assistant.tsx:1079-1093, 1152-1166`。

**必须新建**（现有代码无对应物）：
- 字段级状态徽标（`ai-inferred` / `pending` / `confirmed` / `user-edited` / `rejected`）；
- `quote` 展示与高亮；
- 冲突并排对比；
- "待确认项"跨草稿汇总。

**明确不满足的现有能力**（`AGENT_AUDIT.md` §4.3）：现有审批卡整单二元（`agent-assistant.tsx:1089-1092`）、长文本截断 180 字符（`:1263-1266`）、无来源展示。

### 4.6 验收

| # | 验收项 |
|---|---|
| 1 | 抽取结果每个字段都有非空 `quote`；缺失时抽取直接失败（不产草稿） |
| 2 | 必填字段缺失时草稿状态为 `AWAITING_INFO`，且 `missingFields` 非空 |
| 3 | 重复经历被识别为 `duplicate`，不新建事实 |
| 4 | 字段冲突被识别为 `field-mismatch`，UI 并排展示两个值与各自 `quote` |
| 5 | 未全部确认时提交被拒绝（整批拒绝，不部分写入） |
| 6 | 同一 `idempotencyKey` 重复提交返回相同结果，**不产生重复事实** |
| 7 | 并发提交（两个请求同时提交同一草稿）只有一个成功，另一个 409 |
| 8 | `AI_INFERENCE` 来源的字段无法通过 API 直接置为 `CONFIRMED` |
| 9 | AI 不可用时（`source === "fallback"`）不产草稿、不写库 |
| 10 | 提交后 `CareerFactVersion` 有 `version = 1` 的记录 |
| 11 | 现有功能零回归 |

### 4.7 回滚

删 `CareerStoryDraft` 表 + `src/lib/career/draft-*` + `src/components/story/*` + drafts API。已提交的 `CareerFact` 数据保留（它们是有效事实）。

---

## 5. P4 — Agent 工具接入

### 5.1 目标

让 Agent 能查画像、提议草稿、提交事实、撤回事实。

### 5.2 这是第一个修改现有代码的阶段

| 改动 | 文件 | 风险 |
|---|---|---|
| 新增工具定义 | `src/lib/agent/storyteller-tools.ts`（新文件） | 低 |
| 扩展工具白名单 | `src/lib/agent/career-agent.ts:67-77`（`activeTools`） | **中** |
| 扩展配置卡状态机 | `src/lib/agent/career-agent.ts:200-223`（`getPendingConfiguredWrite`） | **中** |
| 新增一条允许迁移 | `src/lib/agent/message-context.ts:32-35` | **高** |
| 扩展系统提示 | `src/lib/agent/career-agent.ts:255-306`（`buildInstructions`） | 中 |
| 新增前端工具渲染 | `src/components/agent/agent-assistant.tsx:670-764`（part 分发） | 中 |

### 5.3 新增工具

| 工具 | 类型 | 审批 | 说明 |
|---|---|---|---|
| `search_career_profile` | 只读 | 否 | 分页查事实摘要 |
| `get_career_fact` | 只读 | 否 | 按 id 读全文（含字段状态、来源、版本） |
| `propose_career_facts` | 配置卡（无 `execute`） | 否 | 产草稿 ID + 摘要；草稿本身走独立 API 落库 |
| `commit_career_facts` | 写 | **是** | 幂等提交 |
| `revoke_career_fact` | 写 | **是** | 撤回（写新版本） |
| `generate_career_expression` | 写 | **是** | P5 接入，本期只占位 |

### 5.4 `message-context.ts` 的改动（最高风险点）

**不要放宽 `isDeepStrictEqual` 校验**（`src/lib/agent/message-context.ts:38-39`）——那是防客户端改写历史的安全边界。

**新增第三条允许迁移**（照现有两条的形状，`:27-35`）：

```ts
// 现有第 1 条：approval-requested → approval-responded，approval.id 必须来自存储的 part
// 现有第 2 条：input-available → output-available，只对两个配置卡工具
// 新增第 3 条：input-available → output-available，只对 tool-propose_career_facts
```

**必须同时补测试**（照 `src/lib/agent/message-context.test.ts` 的风格）：
- 新迁移被接受；
- **其他工具的 `input-available` → `output-available` 仍被拒绝**（防止误放宽）；
- 客户端改写 `input` 仍被拒绝；
- 客户端新增 assistant 消息仍被拒绝（`:15-17`）；
- 只能续接最后一条仍生效（`:18-20`）。

### 5.5 `prepareStep` 的改动

照 `getPendingConfiguredWrite` 的收窄模式（`src/lib/agent/career-agent.ts:200-223`）：

- `search_career_profile` / `get_career_fact` / `propose_career_facts` 常驻 `activeTools`；
- `commit_career_facts` / `revoke_career_fact` **不常驻**，只在检测到 pendingDraft 时收窄暴露（防止模型凭空提交）。

**风险**：改错 `activeTools` 会让现有 6 个写工具不可见。必须跑 `career-agent.test.ts`（`src/lib/agent/career-agent.test.ts:24-43` 断言配置卡后只暴露那一个写工具）。

### 5.6 系统提示的扩展

在 `buildInstructions`（`src/lib/agent/career-agent.ts:255-306`）新增一段 Storyteller 规则，**必须继承现有 6 条安全语义**（`AGENT_AUDIT.md` §9）：

| 继承项 | 依据 |
|---|---|
| 每个写工具都是审批边界，未拿到 output 不得声称成功 | `career-agent.ts:278` |
| ID 只是内部参数，用户可见文案不得打印 ID | `:279` |
| 配置卡返回后立刻调用写工具 | `:280` |
| 配置卡不写数据、不替代审批 | `:281` |
| 写工具失败不重试、不在同轮发起新写入 | `:282` |
| 上下文可能被裁剪，缺失就问/查，不许猜 | `:283` |

**新增的 Storyteller 规则**（设计稿）：
- 采集时先查 `search_career_profile` 做去重，不确定是否重复时问用户；
- 未确认的草稿不得声称"已记录到职业画像"；
- 不得替用户确认任何字段；
- 追问一次问完，不逐项打断。

### 5.7 工具 schema 变更的历史兼容风险

`validateUIMessages({ messages, tools: agent.tools })`（`src/app/api/agent/chat/route.ts:60`）会在工具定义变化时抛 `TypeValidationError` → 400 "对话历史与当前工具定义不兼容。"（`:85-88`）。

**风险**：新增工具本身不破坏旧会话（只是多了工具），但**修改现有工具的 schema 会**。P4 只新增工具，不改现有 8 个工具的 schema——这是必须遵守的边界。

**验证方式**：用一个 P3 时期创建的历史会话，在 P4 部署后仍能正常打开与继续对话。

### 5.8 验收

| # | 验收项 |
|---|---|
| 1 | `career-agent.test.ts` / `message-context.test.ts` / `workflow-tools.test.ts` / `application-tools.test.ts` / `campus-tools.test.ts` / `thread-store.test.ts` 全绿 |
| 2 | 新增测试：Storyteller 工具的审批边界、紧凑回执（不含隐私数据）、配置卡收窄 |
| 3 | 新增测试：`message-context` 新迁移被接受，且**未放宽**其他工具 |
| 4 | 现有 6 个写工具行为零变化（回归全部 Agent 场景） |
| 5 | P3 时期的历史会话在 P4 后仍可打开与继续 |
| 6 | `commit_career_facts` 在无 pendingDraft 时不可见 |
| 7 | 审批重放不产生重复事实（幂等键生效） |
| 8 | 写工具失败后模型不自动重试（规则 9） |
| 9 | 上下文超限时抛 `AgentContextError` → 422，不执行任何写入（照 `career-agent.test.ts:86-95`） |

### 5.9 回滚

`git revert` P4 的 commit。已提交的事实数据保留。若 `message-context.ts` 的改动有问题，**必须整体回滚**（不能只回滚一半，否则会出现"部分工具允许客户端改写"的不一致状态）。

---

## 6. P5 — 职业表达层

### 6.1 目标

生成简历段落 / 面试自我介绍 / 社交简介 / LinkedIn Summary / 作品集介绍 / 求职信，并保证可溯源。

### 6.2 新增表

`CareerExpression` + `CareerExpressionFactRef`（`CAREER_PROFILE_DESIGN.md` §2）。

### 6.3 关键约束

| # | 约束 | 依据 |
|---|---|---|
| 1 | 只读 `CareerFieldStatus ∈ {CONFIRMED, USER_EDITED}` 的字段 | `CAREER_PROFILE_DESIGN.md` §4.1 |
| 2 | 生成提示禁止新增事实、禁止提升强度 | `src/lib/ai-service.ts:88, 92-96`；`src/lib/ai/application-message.ts:49-51`；`src/lib/ai/interview-preparation-task.ts:51-54` |
| 3 | 输出做事实回溯校验（数字 + 专有名词） | `CAREER_STORYTELLER_DESIGN.md` §7.2 |
| 4 | 无法追溯的 token → 表达状态 `PENDING` 或从内容移除 | 同上 |
| 5 | 复用 `normalizeTailoredResume` 的身份对齐思路 | `src/lib/ai-service.ts:340-368, 422-448` |
| 6 | 复用隐私裁剪，扩展为画像版（证据 `url`/`filePath` 默认不送 AI） | `src/lib/ai/resume-snapshot.ts:1-26` |
| 7 | 表达**不直接写** `ResumeVersion.content` | 硬约束 C1 |
| 8 | 复用现有 `cover-letter` / `greeting` 提示与边界 | `src/lib/ai/application-message.ts:16-58` |
| 9 | `INTERVIEW_INTRO` 复用 `selfIntroduction` 的 `min(20)` 约束 | `src/lib/interview-preparation.ts:83` |

### 6.4 验收

| # | 验收项 |
|---|---|
| 1 | 未确认字段不出现在任何表达产物中 |
| 2 | 表达中的每个数字都能追溯到某条 `CONFIRMED` 事实 |
| 3 | 引用的事实被撤回后，表达被标记（不自动删除） |
| 4 | 有 `jobId` 时不新增事实（对比生成前后的事实集合） |
| 5 | 表达产物不修改 `ResumeVersion.content` |
| 6 | AI 不可用时不产表达、不写库 |
| 7 | 现有功能零回归 |

### 6.5 回滚

删两张表 + `src/lib/career/expression*` + 表达 UI。已生成的表达数据可保留或清理。

---

## 7. P6 — 简历引用与生成

### 7.1 目标

落地 `ResumeFactLink`，实现"从画像生成简历段落"，并保证**编辑简历不覆盖职业事实**。

### 7.2 新增表

`ResumeFactLink`（`CAREER_PROFILE_DESIGN.md` §3.6）。

### 7.3 三条硬规则（必须写成测试）

| 规则 | 验证方式 |
|---|---|
| **R5-a** 写 `ResumeFactLink.expression` 不写 `CareerFact.data` | 集成测试：改表达后 `CareerFact.data` 的 JSON 完全不变 |
| **R5-b** 写 `CareerFact.data` 不自动同步 `ResumeFactLink.expression` | 集成测试：改事实后 `expression` 不变，且 `factVersion` 落后可被检测 |
| **R5-c** `ResumeVersion.content` 结构不变 | 集成测试：全流程后 `content` 的 JSON schema 仍通过 `resumeContentSchema`（`src/lib/resume-content.ts:6-69`） |

### 7.4 软删除交互（易错点）

`ResumeVersion` 在 `trashModels` 里（`src/lib/db.ts:19`），软删时 `ResumeFactLink` 的 `onDelete: Cascade` **不生效**（只在 `purge` 硬删时生效，`src/lib/trash.ts:102-111`）。

**必须在 repository 层显式处理**：查询链接时 join 过滤 `resumeVersion.deletedAt = null`。

### 7.5 编辑器集成

现有编辑器已具备"外部改动与本地未保存编辑共存"的能力（`CURRENT_ARCHITECTURE.md` §7.2）：
- `mergeEditorSections`（`src/lib/resume-adapter.ts:274-442`）；
- `_resumeGeneration` + `dirtyVersion` 防串写（`src/stores/resume-store.ts:212-264`）；
- `setResume` 会清掉待执行的自动保存（`:56-58`）。

**"从画像填充简历"必须走 `setResume` 路径**，不能绕过 store 直接改 `currentResume`，否则会撞上防串写机制。

### 7.6 验收

| # | 验收项 |
|---|---|
| 1 | R5-a / R5-b / R5-c 三条规则的集成测试全绿 |
| 2 | 同一事实被两份简历引用，改一份不影响另一份 |
| 3 | 事实更新后简历不被自动改写，UI 提示"事实已更新" |
| 4 | 简历被软删后，画像侧的引用查询不返回它 |
| 5 | 简历被硬删（purge）后，链接级联删除 |
| 6 | 编辑器的自动保存与画像填充不冲突（500ms 防抖，`src/lib/constants.ts:98`） |
| 7 | 导出/预览/面试快照完全不受影响 |
| 8 | 现有功能零回归 |

### 7.7 回滚

删 `ResumeFactLink` 表 + 相关代码。简历内容不受影响（因为 R5-c 保证从未修改 `content` 结构）。

---

## 8. P7 — 回收站接入（可选，最后做）

### 8.1 目标

让画像事实进入统一回收站。

### 8.2 必须同步改的四处

| 位置 | 改动 | 依据 |
|---|---|---|
| `src/lib/db.ts:19` | `trashModels` 加 `"CareerFact"`（及需要软删的其他画像表） | `$extends` 拦截 |
| `src/lib/trash.ts:4` | `trashKinds` 加 `"careerFact"` | kind 枚举 |
| `src/lib/trash.ts:9-13` | `Delegate` 类型已通用，无需改 | — |
| `src/lib/trash.ts:51` | `listTrash` 的 select 分支加 `careerFact` 的名称字段 | 现有按 kind 分支取 `name` / `title` / `job` |

### 8.3 风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| `restoreAllTrash` 影响面扩大 | `src/lib/trash.ts:67-75` 遍历所有 kind 恢复 | 加测试：画像事实恢复后 `deletedAt` 为 null |
| `purge` 的特殊保护 | 现有对 `interviewSession` 有"子快照未恢复则拒绝删除"（`:104-109`）。画像事实有 `CareerFactField` / `Source` / `Version` 子记录 | 决定是否需要类似保护；建议**不需要**（子记录随事实级联删除即可） |
| 显式 `deletedAt: null` 过滤变成双重过滤 | P1–P6 都在 repository 里显式写了过滤 | 接入后显式过滤变成冗余但无害；**不要立刻删除**，以免回滚时漏过滤 |
| 原生 SQL | 若画像有原生 SQL 写入，必须手写 `deletedAt IS NULL` | `src/lib/db.ts:17-18` |

### 8.4 验收

- 软删的事实出现在回收站列表；
- 恢复后事实与字段状态完整；
- 永久删除后子记录级联清理；
- `restoreAllTrash` / `permanentlyDeleteTrash` 行为正确；
- 现有 5 种 kind 零回归。

### 8.5 回滚

从 `trashModels` / `trashKinds` / `listTrash` 移除画像项。**必须整体回滚**（三处不一致会导致回收站报错）。

---

## 9. 风险登记

| # | 风险 | 等级 | 影响 | 缓解 |
|---|---|---|---|---|
| K1 | 忘记显式 `deletedAt: null` 过滤（P1–P6 期间） | **高** | 软删数据重新出现 | 专项测试 + code review checklist |
| K2 | `message-context.ts` 新增迁移时误放宽现有校验 | **高** | 客户端可改写历史，破坏审批边界 | 必须补"其他工具仍被拒绝"的测试 |
| K3 | `prepareStep` 改错导致现有写工具不可见 | 中高 | Agent 现有功能失效 | 跑 `career-agent.test.ts` 全部断言 |
| K4 | 工具 schema 变更导致历史会话 400 | 中 | 用户历史对话不可用 | P4 只增不改；用真实历史会话验证 |
| K5 | 迁移在 `prestart` 失败导致容器起不来 | 中 | 服务不可用 | 迁移只用 `CREATE TABLE`；先在备份库上演练 |
| K6 | `getAppData()` 被误加画像数据 | 中 | 首屏加载变慢、内存过滤失效 | code review：`getAppData` 签名与返回结构在 P1–P6 不得变化 |
| K7 | 导入时把 AI 改写过的 `highlights` 当事实 | 中 | 事实层被表达污染 | 全部 `PENDING` + `quote` 存原文 + 用户确认 |
| K8 | 幂等键失效导致重复事实 | 中 | 画像出现重复 | 幂等测试 + 唯一性巡检脚本 |
| K9 | 证据文件存进 JSON | 中 | 数据库膨胀 | `filePath` 只存相对路径；`CareerEvidence` schema 禁止二进制 |
| K10 | 表达生成为了迎合 JD 编造内容 | 中高 | 违反核心约束 | 输入门（只读 CONFIRMED）+ 输出门（回溯校验）+ 测试 |
| K11 | 撤回事实时误删简历/表达 | 中高 | 破坏用户数据 | 不级联删除，只标记；测试覆盖 |
| K12 | 编辑器与画像填充的时序冲突 | 中 | 内容被覆盖 | 走 `setResume` 路径；测试 `_resumeGeneration` 机制 |
| K13 | 单例 `CareerProfile` 阻碍未来多用户 | 低 | 未来返工 | 已预留 `profileId` 字段；不引入 `User` 是当前约束下的正确取舍 |
| K14 | 12k 上下文预算在长对话采集中撞墙 | 中 | 采集中断 | 落库即释放 + 分段采集 + `search_career_profile` 重查 |
| K15 | `AgentThread.summary` 仍未使用 | 低 | 上下文压缩缺失 | 不在本计划范围；记忆落在画像事实层（`AGENT_AUDIT.md` §6） |

---

## 10. 不做的事（明确排除）

| # | 不做 | 理由 |
|---|---|---|
| 1 | 不重写项目 | 用户约束 |
| 2 | 不替换 Next.js / Prisma / SQLite / zustand / Vercel AI SDK | "不要为了追求新技术而替换成熟模块" |
| 3 | 不引入微服务 | "不要引入没有必要的微服务"；现有单机单用户形态足够 |
| 4 | 不修改 `ResumeVersion.content` 的结构 | 硬约束 C1（20+ 模块依赖） |
| 5 | 不修改 `getAppData()` 的返回结构 | 硬约束 C4 |
| 6 | 不引入 `User` / 鉴权 / 多租户 | 现有单例 `Settings`（`prisma/schema.prisma:143`）；`CAREER_PROFILE_DESIGN.md` D8 |
| 7 | 不放宽 `mergeLatestMessage` 的 `isDeepStrictEqual` | 安全边界；改为新增允许迁移（§5.4） |
| 8 | 不改现有 8 个 Agent 工具的 schema | 会让历史会话 400（`src/app/api/agent/chat/route.ts:85-88`） |
| 9 | 不用 `generateObject` 替换 `generateText` + JSON Schema | `src/lib/ai/tasks.ts:88-113` 是为兼容各种 OpenAI-compatible 网关 |
| 10 | 不让 AI 自动确认任何字段 | "不要让 AI 未经确认修改职业事实" |
| 11 | 不把 `transferable` / `gap` 放进事实层 | 它们是表达层概念（`CAREER_PROFILE_DESIGN.md` D9） |
| 12 | 不回填历史面试/准备记录里的简历快照 | 硬约束 C8（`src/lib/repository.ts:1099-1105, 1168-1175`） |
| 13 | 不加载 `.agents/skills/*` 到运行时 | 现状是给外部编码智能体读的（`AGENT_AUDIT.md` §8.1）；其语义已落到 schema |
| 14 | 不做画像的云端同步 / 分享 | 超出本次范围 |

---

## 11. 每期的"不要破坏"检查清单

每一期上线前必须逐项确认：

| # | 检查项 | 验证方式 |
|---|---|---|
| 1 | `prisma/schema.prisma` 中现有 9 个模型的列**零变化**（P1–P6） | `git diff prisma/schema.prisma` 只出现新增 model |
| 2 | `getAppData()` 的返回结构零变化 | 类型测试 + `src/components/app/types.ts:45-55` 未改 |
| 3 | `ResumeContent` 类型零变化 | `src/lib/types.ts:11-62` 未改 |
| 4 | 现有 77 个测试文件全绿 | `npm test` |
| 5 | 现有 6 个 Agent 写工具行为零变化 | `career-agent.test.ts` + 手工回归 |
| 6 | 回收站 5 种 kind 零回归（P1–P6） | `src/lib/trash.test.ts` + 手工回归 |
| 7 | 简历编辑/导出/预览零变化 | 手工回归 |
| 8 | 面试快照不被回填 | 检查 `InterviewSession.context.resume` 在画像变更后不变 |
| 9 | 迁移在旧库上可执行且幂等 | 在 P0 备份的副本上演练两次 |
| 10 | 容器 `prestart` 不卡住 | `docker compose up` 观察启动日志 |

---

## 12. 依赖与顺序

```
P0 安全网
  ↓
P1 画像数据层（只增表）
  ↓
P2 画像只读 UI + 简历导入
  ↓
P3 Storyteller 草稿与确认
  ↓
P4 Agent 工具接入        ← 第一个改现有代码的阶段
  ↓
P5 职业表达层
  ↓
P6 简历引用与生成
  ↓
P7 回收站接入（可选）
```

**不可并行**：P3 依赖 P1 的表与 P2 的 UI；P4 依赖 P3 的草稿 API；P5 依赖 P1 的确认状态；P6 依赖 P5 的表达产物。

**可提前并行**：P2 的 UI 组件（列表/详情/表单）与 P1 的 repository 可同期开发；P5 的表达提示词可在 P3 期间并行调优。

---

## 13. 与约束的对应校验

| 用户约束 | 计划中的落点 |
|---|---|
| 不要直接重写项目 | §10 第 1 条；P1–P3 只增不改 |
| 不要为了追求新技术而替换成熟模块 | §10 第 2、9 条 |
| 不要引入没有必要的微服务 | §10 第 3 条 |
| 不要破坏现有简历、岗位、投递和面试数据 | §11 全表；R5-c；C8 |
| 不要让 AI 未经确认修改职业事实 | §4.4 第 5/6 条；§6.3 第 1 条；§10 第 10 条 |
| 优先采用渐进式数据库迁移 | §0.1；P1 纯 `CREATE TABLE`；`scripts/migrate.mjs` 兼容 |
| 先审查，再提交改造计划 | 本文档是计划，**尚未改动任何源码** |
| 每项结论都必须有源码依据 | 全文 `文件:行号` 引用 |
