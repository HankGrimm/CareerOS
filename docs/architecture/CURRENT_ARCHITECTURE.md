# CURRENT_ARCHITECTURE — 现有架构审查

> 审查基线：`Chozzc/Lujie-Careerkit` v0.5.0，commit `5e8ff81`（"Refresh December 17 campus listings and model options"）。
> 本文所有 `文件:行号` 引用均基于该提交。行号会随上游改动漂移，改造前请以 `git blame` 复核。
> 审查方式：只读分析，未修改任何源码。

---

## 1. 技术栈与运行形态

| 维度 | 事实 | 依据 |
|---|---|---|
| 框架 | Next.js 16.4.5 App Router + React 19.2.4 | `package.json:88-90` |
| ORM / DB | Prisma 6 + SQLite（本地文件） | `package.json:34,76`；`prisma/schema.prisma:5-8` |
| 校验 | zod 4（API 入参、AI 输出 schema、存储消息校验） | `package.json:97`；`src/lib/api-request.ts:3`；`src/lib/ai/tasks.ts:2` |
| AI | Vercel AI SDK 6（`ai@6.0.214`、`@ai-sdk/react`、`@ai-sdk/openai`、`@ai-sdk/openai-compatible`、`@openrouter/ai-sdk-provider`） | `package.json:8-12,32` |
| 前端状态 | zustand 5（仅简历编辑器使用）+ 顶层组件 `useState` | `package.json:98`；`src/stores/resume-store.ts:1,38`；`src/components/app/careerkit-app.tsx:152-181` |
| UI | Tailwind 4 + shadcn/base-ui + lucide | `package.json:13,26,80-81,101-102` |
| 导出 | docx / jspdf / modern-screenshot | `package.json:37,41,42` |
| 桌面 | Tauri 2（`src-tauri/`） | `package.json:16,107`；`scripts/desktop-*.mjs` |
| 测试 | vitest 4，测试文件与实现同目录（`*.test.ts`） | `package.json:19,110`；`src/lib/agent/career-agent.test.ts` 等 |
| 部署 | Docker 多阶段构建 + compose；`prestart` 自动跑迁移 | `Dockerfile`；`docker-compose.yml`；`package.json:6,17-18`；`scripts/migrate.mjs:55` |

结论：这是一个**单机、单用户、本地优先**的 Next.js 应用。所有业务数据落在单个 SQLite 文件，AI Key 加密后也存本地（`src/lib/ai/secrets.ts:6-16,43-47`）。不存在多租户、鉴权、远程存储。

---

## 2. 页面结构（App Router）

```
src/app/
├── page.tsx                      # 5 行：redirect("/dashboard")
├── layout.tsx                    # 根布局 + next-intl Provider（:20-34）
├── [view]/page.tsx               # 动态工作台视图（:9-19）
├── library/[[...detail]]/page.tsx# 求职资料库深链（按 job / artifact 定位）
├── resume/edit/page.tsx          # 简历编辑器入口（?version=<id>）
└── api/…                         # 见 §3
```

关键设计：

- **视图枚举集中在 `src/lib/navigation.ts:1-13`**：`NavKey = dashboard | campus | resume | match | pipeline | interview | library | settings | trash`，`NAV_PATHS` 是唯一的路径↔视图映射。`navKeyFromPathname`（`:21-26`）把 `/resume/*`、`/library/*` 归并到对应视图。
- **所有页面都是服务端组件 + 一次性全量注水**：`[view]/page.tsx:18` 调用 `getAppData()`，把 `versions / jobs / applications / interviews / interviewPreparations / settings` 全部塞进 `<CareerKitApp initialData>`（`:19`）。三个页面（`[view]`、`library`、`resume/edit`）都是同一模式，`export const dynamic = "force-dynamic"`。
- **UI 是单页壳**：`src/components/app/careerkit-app.tsx`（1361 行）持有全部业务状态（`:152-181`），各视图是它的子组件（`src/components/{dashboard,campus,resume,match,pipeline,interview,library,settings,app}`）。视图切换只改 `active` state，不重新拉数据；写操作后由各 handler 局部 `fetch` 并 `setState`（如 `:367`、`:382`、`:403`、`:589`、`:616`、`:920`）。
- **首次引导**：`src/lib/first-use-tour.ts:22-35` 定义 10 步（含 `agent` 目标），状态存 `localStorage`（`:37-45`）。

对二次开发的含义：新增"我的职业故事 / 职业画像 / 职业表达工作台"只需在 `NavKey` + `NAV_PATHS` 增加键、在 `careerkit-app.tsx` 增加一个视图分支即可，**不需要重写路由体系**。但要注意 `getAppData()` 是全量加载，新增画像数据后必须评估是否继续塞进 `initialData`（见 `MIGRATION_PLAN.md` 风险登记）。

---

## 3. API Routes 组织方式

```
src/app/api/
├── resume/route.ts                    POST  保存简历版本内容
├── resume-versions/route.ts           POST 新建版本 / DELETE ?scope=optimized
├── resume-versions/[id]/route.ts      PATCH 更新 / DELETE 移入回收站
├── jobs/route.ts, jobs/[id]/route.ts, jobs/[id]/analysis/route.ts
├── applications/route.ts, applications/[id]/route.ts
├── interviews/route.ts, interviews/[id]/route.ts, interviews/[id]/report/route.ts
├── interviews/preparation/route.ts, interviews/preparation/[id]/route.ts
├── campus/route.ts                    GET   只读校招数据集
├── trash/route.ts                     GET/POST 回收站
├── settings/ai/route.ts, settings/ai/test/route.ts, settings/sample-data, settings/reset-data
├── desktop/update/route.ts, github/repo/route.ts
├── ai/resume-analyze|resume-optimize|resume-tailor|resume-import|application-message
└── agent/chat/route.ts, agent/threads/route.ts, agent/threads/[id]/route.ts
```

统一模式（非常一致，改造时应沿用）：

1. **zod schema 就地声明**（如 `src/app/api/resume/route.ts:7-11`）。
2. **`parseJsonRequest(request, schema)` 统一 400**：`src/lib/api-request.ts:9-21`，JSON 解析失败与 schema 不匹配返回同一句"请求参数无效。"，不泄漏内部细节。
3. **Route 只做编排**：调用 `src/lib/repository.ts` 或 `src/lib/ai/*`，然后 `Response.json(...)`。
4. **错误映射到语义化状态码**：例如 `src/app/api/ai/resume-tailor/route.ts:87-98` 把"多个岗位符合"/"JD 已变更"→409，"找不到"→404，"投递记录不属于该岗位"→400；AI 不可用统一 503（`:63-65`）。
5. **AI 路由有 `GET → 204` 的空实现**（`resume-optimize/route.ts:39-41`、`resume-tailor/route.ts:27-29`），是预热/探活约定，`src/lib/ai-route-prewarm.ts` 配套。
6. **Agent 路由是流式**：`src/app/api/agent/chat/route.ts:11` `maxDuration = 60`，返回 `createUIMessageStreamResponse`（`:79-83`）。

值得注意的例外：`src/app/api/settings/ai/route.ts` 没有用 zod，而是把校验下沉到 `updateAiSettings` → `buildAiSettingsPatch` → `validateAiSettingsInput`（`src/lib/ai/settings.ts:77-93`），异常统一 400。这是历史遗留的不一致，新增路由建议统一到 `parseJsonRequest`。

---

## 4. Prisma Schema 与数据库关系

模型清单（`prisma/schema.prisma`）：

```
Resume (19-28) 1 ──< ResumeVersion (30-51) >── 0..1 Job (53-73)
                        │  │  │
                        │  │  └──< InterviewPreparation (123-140)
                        │  └─────< InterviewSession (99-121)
                        └────────< Application (75-97) >── Job
Settings (142-154)   单例 id="singleton"
AgentThread (156-166) 独立，无外键
TrashSnapshot (168-176) 独立，快照恢复用
```

要点：

- **没有 User 模型**。全库是"本机唯一用户"的隐含假设；`Settings.id` 固定 `"singleton"`（`:143`）。
- **`ResumeVersion.content` 是 `Json`**（`:35`），承载完整 `ResumeContent`（`src/lib/types.ts:11-62`）+ 三个内部元数据键 `_tailoringBaseResume / _optimizationMeta / _optimizationStages`（`src/lib/resume-content.ts:223-236`；写入点 `src/lib/repository.ts:1146-1156`）。
- **软删除 + 统一回收站**：`deletedAt` 存在于 ResumeVersion / Application / InterviewSession / InterviewPreparation / AgentThread（迁移 `20261112110000_unified_trash`）。`src/lib/db.ts:19-28` 用 Prisma `$extends` 在**顶层读写**自动注入 `deletedAt: null`，注释明确要求"Raw SQL writers must check deletedAt explicitly"（`src/lib/db.ts:17-18`；实例见 `src/lib/repository.ts:910-933` 的 `json_patch` 原生 SQL）。
- **快照式上下文**：`InterviewSession.context`、`InterviewPreparation.context` 都把当时的 `resume`（`z.unknown()`，`src/lib/interview.ts:38-44`；`src/lib/interview-preparation.ts:3-9`）和 JD 整份存进 JSON，读取时若快照缺失才回落到关联的 `resumeVersion.content`（`src/lib/repository.ts:1099-1105`、`:1168-1175`）。
- **`Application` 与 `Job` 是 1:1**（`@@unique([jobId])`，`:94`），`createApplication` 对并发做了 P2002 兜底（`src/lib/repository.ts:704-710`）。
- **迁移策略**：`prisma/migrations/*` 共 9 个；`scripts/migrate.mjs` 在 `migrate deploy` 之前做两件兼容工作：把老库标记为已应用（`:9-20`），以及把历史 `Resume.content` 搬迁成 `legacy-original-*` 版本、把 `READY` 状态投递改写为 `ARCHIVED`（`:21-50`）。**这是渐进式迁移的现成范式，新增画像表应复用同一入口。**

详见 `DATABASE_AUDIT.md`。

---

## 5. Repository / Service / AI 的调用关系

实际分层（比常见三层更"扁"）：

```
Route (src/app/api/**)
  ├─> src/lib/repository.ts        ← 唯一的 Prisma 出入口（1232 行）
  │      ├─ trash.ts               ← 软删除/快照/恢复
  │      ├─ career-library.ts      ← 资料库视图聚合（纯函数）
  │      ├─ job-analysis.ts        ← 规则版 JD 解析
  │      ├─ sample-data.ts         ← 示例数据
  │      └─ ai/settings.ts + secrets.ts ← AI 设置与加解密
  ├─> src/lib/ai-service.ts        ← 简历 tailor / optimize / analyze
  │      └─ src/lib/ai/tasks.ts    ← runAiObjectTask（统一 JSON 任务）
  │             └─ src/lib/ai/client.ts ← provider 适配
  ├─> src/lib/ai/*                 ← 专项任务：resume-draft / resume-import /
  │                                   interview-tasks / interview-preparation-task /
  │                                   resume-diagnosis / resume-snapshot
  ├─> src/lib/agent/*              ← Agent 工具（内部再调 repository 与 ai-*）
  └─> src/lib/interview-runtime.ts ← 唯一的显式"服务装配"
         └─ src/lib/interview-service.ts ← 依赖注入式 service
```

关键事实：

- **`repository.ts` 承担了业务规则**，而不只是 CRUD：种子数据（`:48-153`）、示例清理与"被编辑过的示例算用户数据"判定（`:181-270`）、岗位去重（`:633-644`）、JD 变更乐观校验（`:586-588`）、占位标签清洗（`:1195-1200`）、AI 设置维护补丁（`:294-307`）。
- **存在一个真正的 Service 层，但只有面试用了**：`src/lib/interview-service.ts:58-131` 用 `createInterviewService({ repository, generateQuestions, generateReport })` 做依赖注入；`src/lib/interview-runtime.ts:8-32` 负责把 repository 与 AI 任务装配起来。这是**项目内已有的、最干净的"领域服务"范式**，Career Storyteller 的草稿/确认逻辑建议照此模式新建，而不是塞进 repository。
- **AI 层是"任务函数"而非类**：`runAiObjectTask`（`src/lib/ai/tasks.ts:37-69`）统一了：缺 Key → fallback（`:41-43`）、未启用 → fallback（`:45-47`）、异常 → fallback（`:66-68`）、成功 → `schema.parse` + `source: "ai"`（`:61-65`）。返回 `AiTaskResult<T> = { data, source: "ai"|"fallback", message }`（`:8-12`）。
  - **重要约定：写路径一律要求 `source === "ai"`，否则抛错**，不允许把 fallback 悄悄写库：`src/lib/agent/workflow-tools.ts:97`、`:133`、`:175`；`src/lib/interview-runtime.ts:19,29`；`src/app/api/ai/resume-tailor/route.ts:63-65`。
- **JSON 输出不用 `generateObject`，而是 `generateText` + JSON Schema 提示 + 手动解析**（`src/lib/ai/tasks.ts:88-113`），配合 `parseAiJsonResponse` 的多候选容错（`:115-131`）。这是为了兼容各种 OpenAI-compatible 网关，改造时不要替换成 `generateObject`。
- **隐私快照**：`buildAiResumeSnapshot`（`src/lib/ai/resume-snapshot.ts:1-26`）在把简历交给模型前删除 `editor`、`_tailoringBaseResume`、`_optimizationMeta`、`_optimizationStages`、logo、`basics.email/phone/links`。所有 AI 任务都走它（`src/lib/ai-service.ts:109,179,248`；`src/lib/agent/application-tools.ts:129`）。
- **事实边界靠"提示规则 + 输出归一化"双保险**：`ai-service.ts` 的硬性规则（`:91-101`、`:155-164`）之外，还有 `normalizeTailoredResume`（`:340-368`）把模型输出**按身份字段对齐回原简历**——`matchByIdentity`/`factIdentity`（`:422-448`）保证条目数量与身份不变，只允许 `highlights`/文案被改写（`:382-420`），技能只能重排不能新增（`:458-466`），奖项只能删不能加（`:468-473`）。**这是"AI 不得捏造事实"在现有代码里的最强机制，Career Storyteller 必须复用同一思路。**

---

## 6. Agent 执行机制

### 6.1 装配（`src/lib/agent/career-agent.ts`）

- `createCareerAgent(settings, locale, currentDate)`（`:33-182`）返回 `ToolLoopAgent`（`:38`），`stopWhen: stepCountIs(8)`（`:42`）限制单轮最多 8 步。
- `prepareCall`（`:45-53`）在每次调用前把 `prompt` 折叠成 `messages` 并统一过 `prepareAgentContext`。
- `prepareStep`（`:54-79`）是**工具白名单状态机**：
  - 若最近存在"已完成的配置卡但对应写工具未执行"，则 `activeTools` 只保留那一个写工具（`:58-64`，由 `getPendingConfiguredWrite` 判定，`:200-223`）。
  - 否则按 `hasRecentToolResult`（`:187-193`）决定暴露 `configure_jd_optimization` 还是 `create_jd_tailored_resume`（`:73`）、`configure_interview` 还是 `create_interview_preparation`/`create_mock_interview`（`:74-75`）。
- 工具清单（`:80-180`）：`search_campus`、`search_pipeline`、`get_resume_context`（只读）；`update_application_card`、`create_resume_from_experience`、`create_jd_tailored_resume`、`create_interview_preparation`、`create_mock_interview`、`update_resume_presentation`（**全部 `needsApproval: true`**）；`configure_jd_optimization`、`configure_interview`（**没有 `execute`**，只有 `inputSchema` + `outputSchema`，是"让用户选参数"的 UI 卡片）。
- 写工具统一用 `toModelOutput` 返回**紧凑回执**（`:105-110`、`:118-121`、`:135-138`、`:152-155`、`:163-167`、`:175-178`），避免把整份生成结果塞回上下文。
- `buildInstructions`（`:255-306`）是唯一的"系统提示"：工具选择规则 10 条（`:273-283`）、校招规则 7 条（`:285-292`）、投递卡片规则 5 条（`:294-299`）、隐私规则（`:301-303`）。其中第 5/7/8/9 条（审批边界、配置卡后必须立刻调用写工具、写工具失败不重试）是**必须继承的安全语义**。

### 6.2 请求链路（`src/app/api/agent/chat/route.ts`）

```
前端 useChat  ──(threadId + 最后一条 message)──>  POST /api/agent/chat
  1. requestSchema 校验（:13-22, :25-26）
  2. getAgentThread 载入历史（:28-29）
  3. getEffectiveAiRuntimeSettings，未配置 → 503（:31-34）
  4. createCareerAgent（:36）
  5. mergeLatestMessage：只允许"续接最后一条"或"确认审批 / 提交配置卡输出"（:37-42 → message-context.ts:13-42）
  6. validateUIMessages + convertToModelMessages（:60-61）
  7. markUnfinishedApprovals：把上次"已批准但结果未知"的审批标记为 output-error 并先落库，防止重复执行（:62-67 → message-context.ts:52-62）
  8. agent.stream({ prompt, abortSignal })（:68）
  9. toUIMessageStream({ onFinish: saveAgentThreadMessages })（:69-78）
 10. createUIMessageStreamResponse + consumeSseStream（:79-83）
 11. 异常 → 400 / 422 / 409 / 500（:84-92）
```

### 6.3 工具实现与"确认后写入"

- 只读工具：`searchCampus`（`src/lib/agent/campus-tools.ts:19-54`，读 `data/campus/current.json`，`src/lib/campus-store.ts`）、`searchApplicationContext`（`src/lib/agent/application-tools.ts:67-111`）、`getResumeContext`（`:113-166`）。三者都是**内存过滤**（`getAppData()` 全量 + `matchesSearch`，`:253-262`），代码里有明确注释承认这是个人小库的临时方案（`:70`）。
- 写工具：`applyApplicationChange`（`:168-229`）先查重、拒绝"已有卡片"（`:216-217`）、备注只追加（`:239-243`）；`workflow-tools.ts` 的四个生成类工具都是"**生成 → 校验 `source === "ai"` → 落库 → 回执**"（`:91-108`、`:110-152`、`:154-182`、`:184-209`）。
- **确认机制**：`needsApproval: true` → AI SDK 产生 `approval-requested` part → 前端渲染审批卡（`src/components/agent/agent-assistant.tsx:1046-1121` 的 `ApplicationApproval`、`:1133-1194` 的 `AgentWriteApproval`，字段明细见 `:1203-1253`）→ 用户点确认调用 `addToolApprovalResponse`（`:734-737`、`:755-758`）→ 再次 POST，服务端 `mergeLatestMessage` 用 `isDeepStrictEqual` **只接受"原操作 + 决策"**，拒绝客户端改写历史（`message-context.ts:22-41`）。
- **配置卡机制**：`configure_*` 无 `execute`，前端用 `addToolOutput` 提交用户选择（`agent-assistant.tsx:703-707`、`:720-724`），服务端 `mergeLatestMessage` 允许这两类 part 从 `input-available` 变 `output-available`（`message-context.ts:32-35`），随后 `prepareStep` 解锁对应写工具。
- **并发保护**：`saveAgentThreadMessages` 用 `updateMany({ where: { id, updatedAt: expectedDate } })` 做乐观锁，冲突抛 `AgentThreadConflictError`（`src/lib/agent/thread-store.ts:52-69`）。
- **上下文预算**：`AGENT_CONTEXT_TOKEN_BUDGET = 12_000`（`message-context.ts:5`），`prepareAgentContext`（`:64-101`）保证"当前轮 + 未完成调用/审批"永不被裁剪（`:82-99`），超限抛 `AgentContextError`（`:7-11`）→ 422。

### 6.4 Skill 的加载与使用

- `.agents/skills/{resume-improvement,prepare-job-interview,mock-interview-coach,job-application-writer}/SKILL.md`（+ `references/*.md` + `agents/openai.yaml`）。
- **应用运行时不加载这些 Skill**：全仓 `src/` 对 `.agents`、`SKILL.md`、`skills/` 的引用数为 0（唯一命中是 `src/lib/ai/resume-import.ts:192` 的提示词文本）。它们是给 Codex / Claude Code 等**外部编码智能体**读的流程文档，README 也是这样描述的。
- 应用内 Agent 的能力完全来自 `career-agent.ts` 的工具定义 + `buildInstructions`；Skill 里的"事实台账 / 已确认·可迁移·未呈现·需确认"四态（`SKILL.md:34-38`）与"受控改写"流程（`:72-81`）**是产品语义的重要参考，但目前没有代码实现**。Career Storyteller 可以把这套四态直接落到数据层字段上（见 `CAREER_PROFILE_DESIGN.md`）。

---

## 7. 前端状态管理与简历编辑器

### 7.1 顶层状态

`src/components/app/careerkit-app.tsx`：

- 20+ 个 `useState`（`:152-181`）持有 `resume / jobs / applications / versions / interviewSessions / interviewPreparations / appSettings / aiSettings` 以及大量 UI 状态（对话框、优化阶段、agentResetKey 等）。
- 派生数据用 `useMemo`（`:190-224`、`:315`）。
- 写操作直接 `fetch` + `setState`，无 SWR/React Query，无全局 store。
- Agent 助手是独立浮层组件 `AgentAssistant`（`src/components/agent/agent-assistant.tsx:70`），通过 `agentResetKey` 与主应用同步刷新。

### 7.2 简历编辑器的双模型与适配层

这是理解"事实 vs 表达"最关键的一段：

- **持久化模型**：`ResumeContent`（`src/lib/types.ts:11-62`）——扁平 JSON：basics / profile / education / experiences / internships / projects / skills / awards / customSections / selfReview + `editor` 设置。
- **编辑器模型**：JadeAI 遗留的 section 模型（`src/types/resume.ts:147-197`，`SectionContent` 联合类型，13 种 section）。
- **适配层**：`src/lib/resume-adapter.ts`
  - `contentToJadeResume`（`:18-131`）：把 `ResumeContent` 生成 section 列表；若 `editor.sections` 已保存则优先复用（`:108`），并在检测到"编辑器外的内容变化"时用 `mergeEditorSections` 合并（`:122-129`）。
  - `jadeResumeToContent`（`:133+`）：反向还原。
- **状态**：`src/stores/resume-store.ts`（zustand）管理 `currentResume + sections`，特性：
  - 载入时为缺失 id 的条目补 `generateId()`（`:60-78`）；
  - 每次修改 `dirtyVersion++` 并触发 500ms 防抖自动保存（`:92-105`、`:266-276`；`src/lib/constants.ts:98`）；
  - **串行保存 + generation 防串写**：`save`（`:212-264`）先复用 `_savePromise`，写入后比对 `_resumeGeneration` 与 `dirtyVersion`，避免"旧编辑会话的迟到结果"覆盖新内容（`:238-248`）；`setResume` 会清掉待执行的自动保存（`:56-58`）。
- **撤销/重做**：`src/stores/editor-store.ts:38-73`，栈上限 50（`src/lib/constants.ts:99`）。
- **模板/主题**：`TEMPLATES` 53 个（`src/lib/constants.ts:19-70`），主题归一化在 `src/lib/resume-theme.ts`。

对二次开发的含义：编辑器已经具备"外部（AI/画像）改动与本地未保存编辑共存"的能力（`mergeEditorSections` + generation 机制），这为"从职业画像填充简历"提供了安全落点。

---

## 8. 部署与运行时约束

- `Dockerfile`：builder 阶段 `npm ci` + `npm run build` + `npm prune --omit=dev`；runner 只拷贝 `.next / public / prisma / scripts/migrate.mjs / data/campus/current.json`，`ENV DATABASE_URL=file:/data/dev.db`，`CMD npm run start -- -H 0.0.0.0`。
- `docker-compose.yml`：`127.0.0.1:3000:3000`、volume `lujie-data:/data`、`restart: unless-stopped`。
- 迁移在 `prestart` / `predev` 自动执行（`package.json:6,17`），因此**新增表必须保证 `prisma migrate deploy` 幂等且向前兼容**。

---

## 9. 现状风险与改造注意事项（供后续文档引用）

| # | 观察 | 依据 | 对 CareerOS 的影响 |
|---|---|---|---|
| A1 | 无 User / 账号体系，Settings 单例 | `prisma/schema.prisma:142-154` | 职业画像需要显式定义"唯一用户"语义，避免未来引入多用户时返工 |
| A2 | `ResumeVersion.content` 同时承载"事实"与"表达" | `src/lib/types.ts:11-62`；`src/lib/repository.ts:1146-1156` | 现有简历**不能**直接当职业事实层（详见 `DATABASE_AUDIT.md` §5） |
| A3 | `getAppData()` 全量加载 + 内存搜索 | `src/lib/repository.ts:310-384`；`src/lib/agent/application-tools.ts:70` | 画像数据增长后需要分页/索引查询，不能继续塞进 initialData |
| A4 | Agent 工具白名单硬编码 | `src/lib/agent/career-agent.ts:54-79` | 新增 Storyteller 工具必须同步改 `prepareStep`，否则模型看不到 |
| A5 | 无草稿/待确认持久化实体 | 审批只存在于 `AgentThread.messages` | Storyteller 需要独立的草稿表（见 `CAREER_STORYTELLER_DESIGN.md`） |
| A6 | 无跨会话记忆（`AgentThread.summary` 字段未被写入） | `prisma/schema.prisma:161`；`src/lib/agent/thread-store.ts` 无 summary 读写 | 记忆必须落在职业画像事实层，而不是会话摘要 |
| A7 | 上下文预算 12k、步数上限 8 | `src/lib/agent/message-context.ts:5`；`src/lib/agent/career-agent.ts:42` | 长对话采集需要分段与"落库即释放上下文"策略 |
| A8 | 写工具非幂等，靠"标记未完成审批"兜底 | `src/lib/agent/message-context.ts:52-62`（注释明确需要事务回执） | Storyteller 写入必须自带幂等键 |
| A9 | 快照式上下文把整份简历复制进面试/准备记录 | `src/lib/repository.ts:1099-1105,1168-1175` | 若画像变更，历史面试材料的"当时事实"语义要保留，不要回填覆盖 |
| A10 | Skill 文档与运行时代码分离 | `.agents/skills/*` 在 `src/` 无引用 | Skill 里的"四态事实台账"需要真正落到 schema 才能生效 |
