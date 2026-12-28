# 本机 AI 中继（Local AI Relay）设计

> 目标：让 AI 请求从**用户自己的电脑**发出，API Key **只存在用户本机**，服务器不再持有任何用户的 Key。
>
> 状态：设计待确认。基线 commit `1d65fb3`（P4 完成）。
> 参考实现：`https://lm.ikale.io`（Dubias）—— 纯前端 + localStorage 存 Key。
> **上游**：用户实际使用 OneAPI 中转站 `https://oneapi-comate.baidu-int.com`，已实测**支持浏览器直连**（见 §4），**无需 Worker 跳板**。

---

## 1. 现状（源码证据）

### 1.1 AI 调用的唯一出口

所有 AI 调用最终都经过 `createAiModel(config)`（`src/lib/ai/client.ts:7-26`），它用服务端配置的 Key 构造 provider，然后由服务端进程发起 HTTP 请求。

**经 `runAiObjectTask`（`src/lib/ai/tasks.ts:37`）的调用点，共 10 处**（不含 `tasks.ts:75` 的连接测试，它复用同一执行器）：

| # | 位置 | 场景 |
|---|---|---|
| 1 | `src/lib/ai-service.ts:76` | 简历 JD 匹配优化 |
| 2 | `src/lib/ai-service.ts:141` | 简历通用优化 |
| 3 | `src/lib/ai-service.ts:206` | 简历诊断 |
| 4 | `src/lib/ai/application-message.ts:70` | 打招呼语 / 求职信 |
| 5 | `src/lib/ai/interview-preparation-task.ts:63` | 面试准备资料 |
| 6 | `src/lib/ai/interview-tasks.ts:109` | 面试题生成 |
| 7 | `src/lib/ai/interview-tasks.ts:127` | 面试题生成（另一入口） |
| 8 | `src/lib/ai/resume-draft.ts:15` | 从口述经历生成简历 |
| 9 | `src/lib/ai/resume-import.ts:47` | 简历解析（文本路径） |
| 10 | `src/lib/career/extraction-task.ts:32` | 职业画像抽取（P3） |

**绕过 `runAiObjectTask`、直接调 `createAiModel` 的 2 处**：

| # | 位置 | 场景 | 形态 |
|---|---|---|---|
| 11 | `src/lib/ai/resume-import.ts:80` | 简历解析 | **多模态（图片）** → 文本 |
| 12 | `src/lib/agent/career-agent.ts:54` | Agent 对话 | 流式 + 工具循环 |

Phase 1 需覆盖 #1–#11；#12 留到 Phase 2。

### 1.2 Key 的当前存储

- 写入：`buildAiSettingsPatch` 用 AES-256-GCM 加密（`src/lib/ai/settings.ts:104`），密钥来自 `LUJIE_SETTINGS_SECRET` 或 `DATABASE_URL`（`src/lib/ai/secrets.ts:43-47`）
- 存储：`Settings.aiApiKey` 字段，按 `userId` 隔离（`prisma/schema.prisma`，`userId String? @unique`）
- 读取：每次调用时 `getEffectiveAiRuntimeSettings()` 查库并解密（`src/lib/repository.ts:446-452`）

**结论**：Key 以加密形式落在服务器 SQLite。服务器被攻破 + 拿到 `LUJIE_SETTINGS_SECRET`（或 `DATABASE_URL`，二者任一）即可解密全部用户 Key。

### 1.3 参考实现的做法（实测 `lm.ikale.io`）

| 事实 | 证据 |
|---|---|
| 纯前端 SPA，无后端业务逻辑 | `assets/index-768e7502.js`，直接引用上游地址 |
| 上游地址硬编码在前端 | `{openai:"https://api.openai.com/v1", anthropic:"https://api.anthropic.com", gemini:"https://generativelanguage.googleapis.com/v1beta"}` |
| 端点路径映射 | `{openai:"/chat/completions", responses:"/responses", anthropic:"/messages"}` |
| Key 存 localStorage | `localStorage.getItem/setItem` 多处出现 |
| CORS 由用户自部署 Worker 解决 | `dubias-api-proxy.example.workers.dev`；提示文案：「Worker 默认只接受来自 {allowed} 的请求。请在 Worker 的 ALLOWED_ORIGINS 中加入 {origin}」 |

---

## 2. 目标架构

### 2.1 链路

```
浏览器                          CareerOS 服务器                 AI 上游
  │                                    │                    (oneapi-comate)
  │ ① POST /api/ai/resume-analyze      │                          │
  │───────────────────────────────────>│                          │
  │                                    │ 拼 prompt / 校验参数      │
  │                                    │ 登记任务，挂起该 HTTP 请求 │
  │ ② 轮询 GET /api/ai/relay/pending    │                          │
  │───────────────────────────────────>│                          │
  │<───────────────────────────────────│ 返回任务规格（无 Key）     │
  │                                    │                          │
  │ ③ 带 Key 直连（浏览器 → 上游，不经服务器）─────────────────────>│
  │<──────────────────────────────────────────────────────────────│
  │                                    │                          │
  │ ④ POST /api/ai/relay/result        │                          │
  │───────────────────────────────────>│ zod 校验 → 后处理 → 写库    │
  │<───────────────────────────────────│ 唤醒 ① 的挂起请求          │
```

**Key 的边界**：Key 存在于浏览器 localStorage，①④ 的请求体里没有 Key，服务器内存里没有 Key。② 返回的任务规格只有 prompt / schema / 模型名 / 上游 baseUrl。③ 完全不经过服务器。

### 2.2 核心设计原则：单点改造

**只改 `runAiObjectTask`（`src/lib/ai/tasks.ts:37-69`）一处**，即可覆盖 #1–#10 共 10 个业务场景，全部 API 路由零改动。

`resume-import.ts` 有两处调用（#9 走 `runAiObjectTask`、#11 直接 `generateText` 传图片），需分别处理。

原因：`runAiObjectTask` 已经是「拼 prompt → 调模型 → zod 校验 → 返回 `{data, source, message}`」的结构。把它内部的「调模型」换成「交给浏览器代发」，外层契约不变。

服务端原样保留的能力（**这些是 P0–P4 的安全成果，一行都不能退**）：

| 能力 | 位置 |
|---|---|
| zod schema 校验 AI 输出 | `tasks.ts:62` `input.schema.parse(result.object)` |
| 简历身份对齐（防 AI 改事实） | `normalizeTailoredResume`（`ai-service.ts:340-368, 422-448`） |
| 用户隔离 | `src/lib/db.ts` 的 `$allOperations` |
| 草稿提交三道门禁 | `assertDraftCommittable`（`career/commit-gates.ts`） |
| 幂等键 | `commitCareerFacts`（`career/commit.ts:45-53`） |
| 「AI 不可用不写库」 | 各路由的 `result.source !== "ai"` → 503 分支 |

**关键点**：浏览器只负责「拿到 prompt，调 AI，把原始文本传回」。所有校验、后处理、落库仍在服务端。

### 2.3 模式切换

新增用户级开关 `aiRelayMode`，取值 `SERVER` | `LOCAL`，存 `Settings` 表。

| 模式 | Key 位置 | 请求出口 | 适用 |
|---|---|---|---|
| `SERVER`（现状） | 服务器加密存储 | 服务器 IP | 内网才能连上游；手机/换设备访问 |
| `LOCAL`（新增） | 本机 localStorage | 用户 IP | 要求 Key 不落服务器 |

默认 `SERVER`（向后兼容，零迁移风险）。用户显式切到 `LOCAL` 后，服务器侧 `aiApiKey` 会被清空。

---

## 3. 中继协议

### 3.1 任务规格（服务器 → 浏览器）

```ts
interface RelayTask {
  taskId: string;              // 服务端生成的 UUID
  providerId: string;          // "deepseek" | "openai" | ...
  model: string;
  upstreamBaseUrl: string;     // 真实上游，浏览器直接用
  path: string;                // "/chat/completions" | "/responses" | "/messages"
  system: string;
  prompt: string;
  schemaDescription: string;   // JSON.stringify(z.toJSONSchema(schema))
  temperature?: number;
  timeoutMs: number;
  createdAt: string;
}
```

对应现有 `defaultGenerateObject`（`tasks.ts:88-113`）的 prompt 拼装方式：`system + "\n必须仅返回一个 JSON 对象..."`，`prompt = "JSON Schema：\n{schema}\n\n任务：\n{prompt}"`。**保持一致**，这样模型行为不变。

### 3.2 任务结果（浏览器 → 服务器）

```ts
interface RelayResult {
  taskId: string;
  ok: boolean;
  text?: string;               // 模型原始输出文本，服务端负责 parseAiJsonResponse
  error?: string;
}
```

**故意传原始文本而不是解析后的对象**：`parseAiJsonResponse`（`tasks.ts:115-131`）含围栏剥离、括号提取、`repairJson` 兜底逻辑，必须留在服务端跑，否则浏览器可以伪造结构绕过 schema。

### 3.3 多模态（简历解析）

`resume-import.ts:79-95` 传图片给模型。中继任务需扩展：

```ts
interface RelayTask {
  // ...
  images?: Array<{ mimeType: string; base64: string }>;
}
```

浏览器侧把图片转 base64 内联进请求体。**注意**：简历图片体积可能很大（多页 PDF 渲染），base64 后会显著膨胀，需要：
- 单任务图片总大小上限（建议 20MB）
- 超出时服务端直接 413，不登记任务

### 3.4 任务生命周期

| 状态 | 含义 |
|---|---|
| `PENDING` | 已登记，等待浏览器取走 |
| `CLAIMED` | 浏览器已取走，正在调 AI |
| `DONE` | 结果已回填 |
| `FAILED` | 浏览器回报失败 / 超时 |

- 挂起的 HTTP 请求最长等待 `RELAY_TIMEOUT_MS`（建议 60s），超时返回 503 + 明确文案，不写库
- 任务在内存中（Map），不落库。理由：① 避免残留 prompt（可能含简历内容）落盘；② 无需迁移；③ 单实例部署够用
- **限制**：进程重启会丢失挂起任务 → 用户看到 503 重试即可。Docker 重启不常见，可接受

### 3.5 并发与隔离

- 任务按 `userId` 分桶，浏览器只能取到自己的任务（服务端 `requireUserId()`）
- 单用户并发上限（建议 3），超出直接 429，防止一个页面打爆
- `taskId` 用 `randomUUID()`，不可预测

---

## 4. 上游 CORS（已实测，无需跳板）

### 4.1 实测结果

对用户实际使用的 OneAPI 中转站 `https://oneapi-comate.baidu-int.com` 发起真实预检请求（`Origin: https://resume.yuzhiying.xyz`）：

| 检查项 | 结果 |
|---|---|
| `OPTIONS /v1/chat/completions` | **204 No Content** |
| `Access-Control-Allow-Origin` | `*` |
| `Access-Control-Allow-Headers` | `*`（含 `authorization`） |
| `Access-Control-Allow-Methods` | `GET, POST, PUT, DELETE, OPTIONS` |
| `Access-Control-Allow-Credentials` | `true` |
| `Access-Control-Max-Age` | `43200`（12 小时缓存预检） |
| `GET /v1/models` 无 Key | 401 `{"error":{"message":"未提供令牌","type":"one_api_error"}}` |
| `POST /v1/chat/completions` 无 Key | 401 |
| `/api/v1/models` | 302（非 API 路径） |
| `/v1` | 405 |

**结论**：标准 OneAPI 中转站，OpenAI 兼容格式，**浏览器可直接带 Key 调用，不需要任何跳板**。

### 4.2 因此删除的组件

相比「Worker 跳板」方案，以下全部不需要：

| 原设计组件 | 状态 |
|---|---|
| `docs/worker/ai-relay-worker.js` | ❌ 删除 |
| 设置页 Worker 部署指引 | ❌ 删除 |
| 设置页 Worker 地址输入 + 连通性测试 | ❌ 删除 |
| 浏览器侧 `workerUrl` 配置 | ❌ 删除 |
| `ALLOWED_ORIGINS` 白名单安全要求 | ❌ 不适用 |

设置页交互简化为「选服务商 + 填 Key + 测试连接」，与现有服务器模式基本一致，仅 Key 存本机。

### 4.3 两条必须写进文档的注意事项

**① `Access-Control-Allow-Origin: *` 的含义**

该中转站对**任何网站**开放浏览器调用。这不影响本方案的安全性（Key 在用户本机，只有用户自己的页面能读取），但意味着：
- 不要把 Key 写进任何会被第三方页面读取的地方
- 该中转站的 Key 一旦泄露，可被任意网页直接使用

**② 内网可达性风险（需用户确认）**

域名 `baidu-int.com` 是百度内网域名。如果该中转站**只在特定网络可达**：
- 用户在外面用本机直连 → 可能连不上 → 503
- 服务器若在内网 → 服务器模式反而能连

**因此 `SERVER` 模式必须保留为可切换的备选**，不能只做 LOCAL 模式。此项需用户在实施前确认网络可达性。

### 4.4 其他服务商（未实测）

若用户将来换用其他上游，CORS 支持情况需重新实测。已知情况（依据官方文档，未实测）：

| 上游 | 浏览器直连 |
|---|---|
| OpenRouter | ✅ 支持 |
| Anthropic | ✅ 需加 `anthropic-dangerous-direct-browser-access: true` |
| Ollama | ✅ 需配 `OLLAMA_ORIGINS` |
| OpenAI 官方 | ❌ 不支持 |
| DeepSeek / 通义 / Moonshot / 智谱 / 火山 / 硅基流动 | ❓ 未实测 |

**设计决策**：浏览器侧在调用失败且错误特征为 CORS 时，给出明确提示「该服务商不支持浏览器直连，请改用服务器模式」，而不是笼统的请求失败。

---

## 5. 本机存储与安全模型

### 5.1 存储结构

```ts
// localStorage key: "lujie-careerkit:local-ai:v1"
{
  apiKey: string;              // 明文
  providerId: string;
  model: string;
  baseUrl: string;             // 上游地址，默认 https://oneapi-comate.baidu-int.com/v1
}
```

按 `userId` 分 key（`...:local-ai:v1:{userId}`），同浏览器多账号不串。

### 5.2 诚实的风险对比

| 风险 | `SERVER` 模式（现状） | `LOCAL` 模式 |
|---|---|---|
| 服务器被攻破 | **全部用户 Key 一次性泄露** | Key 不在服务器，**零泄露** ✅ |
| 页面 XSS | 偷不到 Key（但能冒充用户改数据） | **Key 被偷** ❌ |
| 传输链路 | Key 不出服务器 | Key 在浏览器 → 上游之间（不经服务器） |
| 浏览器插件读取 localStorage | 无影响 | **Key 被读** ❌ |
| 请求出口 IP | 服务器 | 用户本机 ✅ |

**必须向用户说清的取舍**：`LOCAL` 模式把风险从「服务器一次全泄露」转成「单台设备逐个泄露」。多人各自配 Key 时，前者是最坏结果，`LOCAL` 明显更优；但它**不是无风险**。

`localStorage` 与 cookie 不等价：HttpOnly cookie 对 JS 不可读（XSS 偷不走），localStorage 对 JS 可读。本场景下 Key 必须对 JS 可读（否则浏览器无法用它调 AI），所以**无法使用 HttpOnly**。

**不采纳**「用登录密码派生密钥加密存储」：需要每次会话输密码解密，交互代价高于安全收益；且 XSS 若能执行 JS，也能读内存里的明文。

### 5.3 缓解措施

- 静态扫描：Key 只在固定的 `src/lib/ai/local-relay-client.ts` 里读写，不散落
- 设置页明文展示当前模式与 Key 存放位置
- 提供「清除本机 Key」按钮，一键 `removeItem`
- 文档提示：不要在公共电脑开启 `LOCAL` 模式

---

## 6. 失败模式

| 场景 | 行为 |
|---|---|
| 用户没配本机 Key | 任务登记前就拒绝 → 503「请先在设置中配置本机 AI」 |
| 上游不可达（网络/内网限制） | 浏览器回报 error → 服务端 503，提示可切换服务器模式 |
| CORS 被拒（换用不支持直连的服务商） | 浏览器识别 `TypeError: Failed to fetch` + 无响应 → 503「该服务商不支持浏览器直连，请改用服务器模式」 |
| 上游返回 4xx/5xx | 浏览器透传 status + body → 服务端 503 + 摘要 |
| 浏览器关闭 / 超时 | 60s 后服务端 503「本机 AI 未响应」，不写库 |
| 模型返回非 JSON | 服务端 `parseAiJsonResponse` + `repairJson` 兜底；仍失败则 503 |
| 并发超限 | 429 |
| 进程重启丢任务 | 挂起请求断开 → 503 重试 |
| Cloudflare 100s 超时 | 60s 超时先于它触发 → 503 而非 524（**比现状更好**） |

**统一原则**：任何失败都走现有的 `source: "fallback"` 路径，**不写库**（P3 已验证的 503 行为）。

---

## 7. 改动清单

### 7.1 新增

| 文件 | 职责 |
|---|---|
| `src/lib/ai/relay-store.ts` | 内存任务表（登记/取/回填/超时/并发限制），按 userId 分桶 |
| `src/app/api/ai/relay/pending/route.ts` | 浏览器取任务（GET） |
| `src/app/api/ai/relay/result/route.ts` | 浏览器回填结果（POST） |
| `src/lib/ai/local-relay-client.ts` | 浏览器侧：localStorage 读写 + 直连上游（OpenAI 兼容 `/chat/completions`） |
| `src/components/settings/local-ai-panel.tsx` | 设置页：模式切换、Key 输入、服务商/模型选择、测试连接 |
| `prisma/migrations/*_add_ai_relay_mode/migration.sql` | 加 `Settings.aiRelayMode`，纯 `ALTER TABLE ADD COLUMN` |

### 7.2 修改

| 文件 | 改动 | 风险 |
|---|---|---|
| `src/lib/ai/tasks.ts:37-69` | `runAiObjectTask` 内按模式分流：LOCAL 走中继，SERVER 保持原样 | **高**（AI 唯一出口） |
| `src/lib/ai/resume-import.ts:79-95` | 多模态调用点走中继 | 中 |
| `src/lib/ai/settings.ts` | 加 `aiRelayMode` 读写；LOCAL 模式清空 `aiApiKey` | 中 |
| `src/lib/repository.ts` | `getAiSettingsPayload` / `updateAiSettings` 透出新字段 | 低 |

**不改**：`src/lib/agent/career-agent.ts`（Phase 1 范围外，Agent 仍用 SERVER 模式）。

### 7.3 数据库迁移

```sql
ALTER TABLE "Settings" ADD COLUMN "aiRelayMode" TEXT NOT NULL DEFAULT 'SERVER';
```

纯加列，带默认值，不影响现有行。回滚 = 删列。

---

## 8. 验收

| # | 验收项 |
|---|---|
| 1 | `LOCAL` 模式下，服务器数据库 `Settings.aiApiKey` 为空 |
| 2 | 浏览器 DevTools → Network，①④ 请求体不含 Key；② 返回的任务规格不含 Key；③ 直连上游不经服务器 |
| 3 | 上游看到的请求来源是用户 IP，不是服务器 IP |
| 4 | #1–#11 共 11 个场景在 LOCAL 模式全部可用 |
| 5 | `SERVER` 模式行为与改动前完全一致（回归） |
| 6 | Key 未配 / 上游不可达 / CORS 被拒 / 超时 / 非 JSON → 均 503 且**不写库** |
| 7 | 跨用户取任务 → 取不到（任务按 userId 分桶） |
| 8 | 并发超限 → 429 |
| 9 | 用户隔离回归：`src/lib/db.isolation.test.ts` 全绿 |
| 10 | 全量测试无新增失败（基线：7 个已知失败，见 §9） |
| 11 | 简历解析（多模态）在 LOCAL 模式可用 |
| 12 | 切换模式后，服务器侧 Key 被清空且提示用户 |

---

## 9. 已知基线问题（与本设计无关）

`git stash` 在干净工作树验证过，以下 7 个失败在改动前就存在：

- `src/lib/trash.test.ts` — 1 个（`moves a whole role archive...`）
- `src/app/api/ai/resume-tailor/route.integration.test.ts` — 6 个（多数 30s 超时）

---

## 10. 分阶段实施

### Phase 1（本设计范围）

10 个 `runAiObjectTask` 场景 + 简历解析多模态（#11），共 11 个场景走中继。Agent（#12）仍用 SERVER 模式。

### Phase 2（不在本设计范围）

Agent 对话（`career-agent.ts:54`）搬到浏览器。需要重写 `ToolLoopAgent` 传输层，工具从「调 Prisma」改成「调 HTTP API」。

**Phase 2 会影响 P4 的安全成果**，必须重新验证：

| P4 成果 | Phase 2 风险 |
|---|---|
| `mergeLatestMessage` 防客户端改写历史 | 历史归浏览器管 → 信任模型需重设计 |
| 审批边界（`needsApproval`） | 审批决策在浏览器 → 需服务端二次确认 |
| 配置卡收窄（`getCareerActiveTools`） | `prepareStep` 在浏览器跑 → 可被绕过 |
| 幂等键 | 需保留服务端校验 |
| 跨用户 404 | 工具改 HTTP 后需确认每个端点仍隔离 |

### 动手前必须先确认

| # | 事项 | 状态 |
|---|---|---|
| 1 | 上游 CORS 支持 | ✅ **已实测**，支持直连（§4.1） |
| 2 | 内网可达性：`baidu-int.com` 在用户常用网络是否可达 | ⚠️ **需用户确认**。若仅内网可达，LOCAL 模式会 503，必须保留 SERVER 模式备选 |
| 3 | 部署环境的 Cloudflare 超时配置（当前 100s 会出 524） | ⚠️ 建议确认；本设计 60s 超时先于它触发 |
| 4 | 换用其他服务商时的 CORS 情况 | ❓ 未实测，见 §4.4 |

---

## 11. 回滚

- `git revert` Phase 1 commit
- 迁移删 `aiRelayMode` 列
- 已切到 LOCAL 的用户需在设置页重新填服务器 Key（这是有意的：服务器侧 Key 已被清空）
