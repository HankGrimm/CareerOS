# CareerOS 鉴权与用户隔离设计（已实施）

> 基线：Lujie-Careerkit v0.5.0 / commit `5e8ff81`
> 实施日期：2026-12-24
> 目标：账号密码登录、退出登录、所有业务数据按用户隔离，且不破坏已有简历 / 岗位 / 投递 / 面试数据。

## 1. 为什么必须新增这一层

原始项目是**单用户本地应用**，源码证据：

- `prisma/schema.prisma` 全文无 `User` / `Account` / `Session` 模型。
- `Settings` 为全局单例：`id String @id @default("singleton")`（原 `schema.prisma:143`），`ensureSettings()` 只维护这一条记录（`repository.ts:272-308`），AI API Key 属于全局。
- `Resume` / `ResumeVersion` / `Job` / `Application` / `InterviewSession` / `InterviewPreparation` / `AgentThread` / `TrashSnapshot` 均无 `userId`。
- 无鉴权中间件；`src/app/api/**` 共 29 个路由直接读写全量数据，`getAppData()`（`repository.ts:310-384`）一次性返回所有记录。
- 软删除由 `src/lib/db.ts:19-28` 的 `$extends` 全局拦截，不含用户维度。

在公网部署（`resume.yuzhiying.xyz`）下，这等同于所有访客共享同一份简历和 AI Key，因此必须先补隔离层。

## 2. 数据模型改造（渐进式，只增不删）

新增 2 张表，9 张业务表增加可空 `userId String?` 并建索引：

| 模型 | 字段 | 迁移文件 |
|---|---|---|
| `User` | `id`, `email @unique`, `passwordHash`, `name`, `createdAt`, `updatedAt` | `20261224161000_add_auth_and_user_isolation/migration.sql:3-13` |
| `Session` | `id`, `tokenHash @unique`, `userId → User.id (CASCADE)`, `expiresAt`, `createdAt` | 同上 `:15-26` |
| `Resume` / `ResumeVersion` / `Job` / `Application` / `InterviewSession` / `InterviewPreparation` / `AgentThread` / `TrashSnapshot` | `+ userId String?` + `@@index([userId])` | 同上 `:28-60` |
| `Settings` | `+ userId String? @unique`，主键从 `"singleton"` 改为 `cuid()`，`+ @@index([userId])` | 同上 `:48-51` + `20261224162000_add_settings_user_id/migration.sql:2` |

**为什么不把 `userId` 设为 NOT NULL**：渐进式迁移要求现有 400KB 生产库零改写语义；回填由应用层引导管理员完成，避免迁移阶段锁表或失败。应用层通过 `db.ts` 强制所有新行带 `userId`。

**现有数据归属**：`ensureBootstrapAdmin()`（`src/lib/auth/bootstrap.ts:25-58`）在首次请求时若 `User` 表为空，创建初始管理员并把全部 `userId IS NULL` 的业务行回填为管理员 ID（`claimUnownedRows`）。已有简历版本 `cmy18oz6u0004mq3ysxwjord2` 实测归属 `admin@careeros.local`，3 条历史版本全部保留。

## 3. 密码与会话

- **密码哈希**：`node:crypto` 的 `scryptSync(password, salt, 64)` + 16 字节随机盐，`timingSafeEqual` 比对，格式 `scrypt:<salt>:<hex>`（`src/lib/auth/password.ts`）。零新增依赖，无外部认证服务。
- **会话**：32 字节随机 token（base64url），库中只存 `sha256(token)`（`hashSessionToken`，`src/lib/auth/session.ts:10-12`），有效期 30 天；Cookie `careeros_session` 为 `HttpOnly`、`SameSite=Lax`、`Path=/`，HTTPS（经 `x-forwarded-proto`）时自动带 `Secure`。
- **退出登录**：`POST /api/auth/logout` 删除库中 Session 行并清除 Cookie（`session.ts:48-55`），旧 Cookie 立即失效。
- **初始管理员凭据**：未设置 `LUJIE_ADMIN_PASSWORD` 时随机生成 16 字符密码，写入容器卷 `/data/admin-credentials.txt`（mode 0600），仅在日志打印账号名，不打印密码；可通过 compose 的 `LUJIE_ADMIN_EMAIL` / `LUJIE_ADMIN_PASSWORD` 覆盖。

## 4. 全局鉴权门禁（`src/proxy.ts`）

Next.js 16 的 `proxy.ts`（Node.js 运行时，替代 middleware）在渲染和路由前执行：

1. 保留原有桌面端 sidecar 边界（`LUJIE_DESKTOP_SESSION` 分支，`proxy.ts:13-43`）。
2. Web 部署下保留跨站写保护（`sec-fetch-site: cross-site` 的非只读 `/api/*` → 403，`proxy.ts:49-52`）。
3. 删除客户端传入的 `x-careeros-user-id`，防止伪造（`proxy.ts:54-56`）。
4. 调用 `ensureBootstrapAdmin()` + `resolveSessionToken(cookie)`（`proxy.ts:58-59`）。
5. 放行 `/login`、`/api/auth/*` 与静态资源；其余未登录请求：页面 → 307 `/login`，`/api/*` → `401 {"error":"请先登录。"}`（`proxy.ts:64-76`）。
6. 已登录请求注入 `x-careeros-user-id` 头供下游读取（`proxy.ts:78-79`）。

## 5. 数据隔离的执行点

**核心机制：`src/lib/db.ts:43-70` 的 `$allOperations` 异步拦截器**

- 从 `next/headers` 的 `headers()` 读取 `x-careeros-user-id`（`src/lib/auth/current-user.ts:8-16`）；请求作用域外（单测 / CLI）返回 `null`，保持单测兼容。
- 对 9 张用户表：
  - `where` 操作自动追加 `userId`（仅当调用方未显式指定 `userId`，因此 `claimUnownedRows` 的 `where: { userId: null }` 不会被覆盖）；
  - `create` / `upsert` 自动给 `data` / `create` 盖 `userId` 戳。
- 因为 `repository.ts` 与 `thread-store.ts` 是仅有的两个 Prisma 调用点（其余模块通过它们访问），这一层即可覆盖全部常规读写，包括 Agent 会话。

**绕过扩展的直连路径均已显式加 userId**

| 位置 | 处理 |
|---|---|
| `repository.ts:179-183` `moveWorkspaceToTrashAndRestoreSamples` | `database.$transaction` 透传 `userId` 给 `createSampleData` 和 `moveWorkspaceToTrash` |
| `repository.ts:193-281` `clearSampleData` | 所有 `where` 与 `create` 显式带 `userId` |
| `repository.ts:696` `createApplication` 查重 | `database.application.findUnique({ where: { jobId, userId } })` |
| `repository.ts:916-945` `interviewSessionRepository.saveProgress` 原生 SQL | 三条 `UPDATE "InterviewSession"` 均加 `AND "userId" = ${userId}` |
| `trash.ts` 全文 | 所有 `findMany` / `updateMany` / `deleteMany` / `create` / `findUniqueOrThrow` 显式带 `userId` |
| `repository.ts` 中 13 处 `id: "singleton"` | 全部改为按当前用户 `userId` 查询与更新；`Settings` 按用户一人一行 |

**示例数据**：新注册账号在 `/api/auth/register` 创建 `Settings` 时置 `sampleDataCleared = true`（`register/route.ts:33`），因此新账号工作区为空，不会与管理员的示例数据固定 ID 冲突；管理员原有数据不受影响。

## 6. 前后端入口

- `GET/POST /api/auth/login`、`/api/auth/register`、`POST /api/auth/logout`、`GET /api/auth/me`（`src/app/api/auth/*`）。
- `src/app/login/page.tsx`：登录 / 注册切换表单，提交成功后跳 `/dashboard`。
- `src/components/app/app-topbar.tsx` 的 `AccountLogout`：顶栏新增退出登录按钮，悬停显示当前邮箱，点击调用 `/api/auth/logout` 后跳 `/login`；桌面端（`window.__TAURI__`）隐藏。

## 7. 验证结果（生产容器实测）

| 检查 | 结果 |
|---|---|
| 未登录 `GET /dashboard` | `307 → /login` |
| 未登录 `GET /api/resume`（直连及经 router） | `401 {"error":"请先登录。"}` |
| 管理员登录 | `200`，`me` 返回 `admin@careeros.local`，`/dashboard` 与 `/api/settings/ai` 均 `200` |
| 历史简历归属 | `cmy18oz6u0004mq3ysxwjord2.userId = admin ID`，3 条版本全部保留 |
| 注册第二账号 | `201`，`/dashboard` `200`，页面数据中 **0 次**出现管理员版本 ID，回收站为空 |
| 第二账号 PATCH 管理员版本（合法 body） | `500`（Prisma 找不到记录），管理员版本 `updatedAt` 未变 |
| 第二账号退出登录 | `200`，随后 `/api/resume` → `401` |
| 单元测试与构建 | `npm run build` 通过；`src/proxy.test.ts`、`src/app/api/resume/route.test.ts` 已同步更新 |

## 8. 已知限制与后续建议

1. **注册当前开放**：任何访问 `/login` 的人都能注册新账号（新账号数据隔离，看不到管理员数据）。若只希望自己使用，可在 `proxy.ts` 中关闭 `/api/auth/register` 或加邀请码。
2. **暂无修改密码 / 找回密码**：初始管理员密码保存在 `/data/admin-credentials.txt`，建议登录后补充「修改密码」入口；忘记密码可在容器内重置 `User.passwordHash` 或删除 `admin-credentials.txt` 后重建管理员。
3. **桌面端模式**：`LUJIE_DESKTOP_SESSION` 分支仍沿用原 sidecar 边界，不走多用户账号，符合本地单用户桌面形态。
4. **SQLite 单文件并发**：多用户同时大量写入时可能出现 `SQLITE_BUSY`，后续若用户量增长再评估 WAL 模式或迁移 PostgreSQL；当前不引入额外服务。
5. **公开仓库注意**：`HankGrimm/CareerOS` 为 Public，密码哈希与会话 token 仅存于运行库 `/data/dev.db`（未入库），但部署时不要把 `.env` 中 `LUJIE_ADMIN_PASSWORD` 提交到仓库。
