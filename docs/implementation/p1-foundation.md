# P1 实施记录：工程底座与数据层

- 文档编号：LF-IMPL-P1-001
- 实施日期：2026-12-06
- 对应计划：`docs/developments.md` 4.2 P1（原排期 D1～D3，12/07～12/09）
- 关联决策：`docs/adr/0001-mvp-decisions.md`
- 状态：已完成，已通过 PR #2 合入 `origin/dev`，CI 通过

## 1. 结论

P1 退出标准全部满足：

- `GET /api/v1/health` 返回 200 与 `{ "data": { "status": "ok" } }`；
- 空库执行 `0001_init` 迁移成功，seed 可重复执行且不重复写入；
- 6 张表、外键、唯一约束与索引已落库；
- 前端壳在 <http://localhost:5173> 打开，未知路由显示 404；
- `pnpm typecheck`、`pnpm lint`、`pnpm build`、`pnpm test` 全部通过（11 个测试）。

## 2. 交付内容

### 2.1 共享契约（`packages/shared`）

| 文件 | 内容 |
| --- | --- |
| `src/constants.ts` | 录音状态、失败阶段、待办状态、自评状态、音频上限、分页与文本上限 |
| `src/errors.ts` | 10 个统一错误码、HTTP 状态映射、错误体类型、`isErrorCode` |
| `src/types/api.ts` | `ApiSuccess` / `ApiResponse` / `PaginationMeta` / `HealthDto` / `isApiErrorBody` |
| `src/types/recording.ts` | `RecordingDto`、`CreateRecordingRequest`、`RecordingListQuery` |
| `src/types/transcript.ts` | `TranscriptDto`、`TranscriptSegmentDto` |
| `src/types/learning.ts` | 知识点、待办、卡片 DTO 与更新请求 |
| `src/__tests__/contracts.test.ts` | 契约测试（5 个） |

约定：

- 数据库 `snake_case`，接口 DTO `camelCase`；
- 时间以 ISO 8601 字符串出接口，数据库存 UTC；
- 状态与枚举使用 `as const` 数组 + 联合类型，数据库存字符串，便于 MySQL 迁移；
- DTO 不包含服务端 `filePath` 等内部字段。

### 2.2 数据层（`apps/server`）

| 项 | 实现 |
| --- | --- |
| ORM | Prisma 7.10.1 + `@prisma/adapter-better-sqlite3` |
| Schema | `apps/server/prisma/schema.prisma`，6 个模型、`@@map` / `@map` |
| 迁移 | `prisma/migrations/20261206111231_0001_init` |
| 主键 | 应用生成 UUID v7（`uuid` 的 `v7()`）；seed 使用固定 ID |
| 外键 | 录音删除级联；知识点/待办/卡片来源字段 `SET NULL` |
| 索引 | 列表状态+时间、分段 `(transcript_id, seq_no)` 唯一、知识点排序、待办状态/截止时间、卡片复习状态 |
| seed | `prisma db seed` → `prisma/seed.ts` → `src/db/seed.ts`；固定 ID + 聚合根存在性判断，幂等 |
| 仓储 | `src/repositories/{recording,transcript,knowledge-point,todo,flashcard}.repository.ts`，ORM 只出现在 `db/` 与 `repositories/` |

seed 写入一条 `[演示] 操作系统：进程与线程` 录音及 3 段转写、2 个知识点、2 条待办、2 张卡片，用于 P2～P4 的界面联调。演示数据不包含真实音频文件，P6 再补充可播放的验收素材。

### 2.3 服务端基础

| 能力 | 实现 |
| --- | --- |
| 应用入口 | `src/app.ts`（可测试的 `createApp`）、`src/index.ts`（监听、优雅退出） |
| 环境变量 | `src/config/env.ts`；`DATABASE_URL` / `UPLOAD_DIR` 统一解析为绝对路径 |
| requestId | `src/middleware/request-id.ts`；接受合法上游 ID，否则生成 UUID，写入响应头 |
| 日志 | `src/lib/logger.ts`；JSON 结构化，支持 `LOG_LEVEL`，不输出音频/全文/卡片内容 |
| CORS | `src/middleware/cors.ts`；仅允许 `WEB_ORIGIN`，暴露 Range/Content-Range 等头 |
| 错误处理 | `src/lib/app-error.ts` + `src/middleware/error-handler.ts`；统一错误体，区分 400/413/404/500 |
| 健康检查 | `GET /api/v1/health` 返回 `{ data: { status: "ok" } }` |
| 请求日志 | `src/middleware/request-logger.ts`；健康检查成功只记 debug |

### 2.4 前端壳

| 能力 | 实现 |
| --- | --- |
| 主题 | `src/theme.ts` + AntD `ConfigProvider`（中文 locale） |
| 路由 | `src/router.tsx`（React Router 7），`/` 首页，`*` 404 页 |
| 布局 | `src/layouts/AppLayout.tsx`（Header / Content / Footer） |
| HTTP | `src/lib/http.ts`；超时、统一解析 `{ data }`、错误转 `ApiError` |
| 错误提示 | `src/lib/error-messages.ts`；10 个错误码的中文兜底文案 |
| 首页 | 展示健康检查状态、数据层说明与下一步计划；失败时可重试 |
| 开发代理 | `vite.config.ts` 将 `/api` 代理到 `http://127.0.0.1:3000` |

## 3. 与计划书的差异

| 项 | 计划书 | 实际 | 原因 |
| --- | --- | --- | --- |
| Prisma 版本 | “Prisma ORM，版本由 lockfile 锁定” | 7.10.1 + `better-sqlite3` 驱动适配器 | 7.x 当前稳定版；8.0 仍是 RC，避免使用未稳定大版本 |
| 生成客户端 | `@prisma/client` 默认生成 | `prisma-client` 生成到 `src/generated/prisma`，`importFileExtension = "js"` | Prisma 7 强制自定义输出；`.js` 导入与 NodeNext 编译兼容 |
| 迁移命名 | `0001_init.*` | `20261206111231_0001_init` | Prisma Migrate 使用时间戳前缀；ADR 已约定“时间戳 + 顺序号”等价 |
| CHECK 约束 | ER 图要求长度/范围 CHECK | 外键、唯一、索引落库；长度/枚举在共享常量与 service 校验 | Prisma schema 无法声明 CHECK，手改迁移易与后续迁移漂移；按 ER 文档“可下沉则下沉”执行 |
| `DATABASE_URL` 基准 | 注释写“以 schema.prisma 为基准” | 以 `apps/server`（`prisma.config.ts`）为基准，运行时归一化为绝对路径 | Prisma 7 由 `prisma.config.ts` 提供 URL，CLI 与运行时必须同一基准 |
| seed 时点 | P6 写演示数据 | P1 先写入固定 ID 的演示数据 | 便于 P2～P4 联调；P6 只做扩展与验收素材 |
| 服务端 watch | 未指定 | `node --watch --import tsx` | 实测 `tsx watch` 在 `pnpm -r --parallel` 下子进程不绑定端口；Node 原生 watch 稳定 |
| DB 测试目录 | 未指定 | `apps/server/.tmp-tests/`（gitignore） | Windows 下 Prisma schema engine 无法在系统临时目录创建 SQLite 文件，项目内目录可复现 |
| CORS | 计划未列依赖 | 手写白名单中间件，不引入 `cors` 包 | 行为简单，减少依赖 |

补充：SQLite 默认 `foreign_keys=OFF`，Prisma 7 的驱动适配器不会自动开启；`createPrismaClient` 在连接后显式执行 `PRAGMA foreign_keys = ON`，否则迁移中的级联删除/SET NULL 不生效。

## 4. 验收结果

### 4.1 命令

| 命令 | 结果 |
| --- | --- |
| `pnpm install` | 通过；better-sqlite3 预编译成功，Prisma 引擎就绪 |
| `pnpm typecheck` | 通过（shared / server / web） |
| `pnpm lint` | 通过 |
| `pnpm build` | 通过；web 产物约 805 KB（gzip 260 KB），有 chunk 体积提示 |
| `pnpm test` | 通过；shared 5 个 + server 6 个，共 11 个测试 |
| `pnpm db:migrate` | 空库应用 `0001_init` 成功 |
| `pnpm db:seed` × 2 | 第一次写入，第二次输出“已存在，跳过”，计数不变 |
| `pnpm dev` | shared / server / web 同时启动，健康检查与 Vite 代理均返回 200 |
| GitHub PR #2 | Squash 合入 `origin/dev`，合并提交 `2d88186`；PR CI 与 `dev` CI 均通过 |

### 4.2 手工验证

- `GET http://127.0.0.1:3000/api/v1/health` → `200 {"data":{"status":"ok"}}`，响应带 `X-Request-Id`；
- `GET http://localhost:5173/api/v1/health` → 经 Vite 代理返回同上；
- 首页健康检查显示「正常」；
- 访问 `/not-found` 显示 404 页面与「返回首页」按钮；
- 浏览器窗口 1280×800 下无横向滚动。

截图：

![P1 首页健康检查](screens/p1-home.png)

![P1 未知路由 404](screens/p1-not-found.png)

## 5. 已知限制与风险

1. **业务接口尚未接入**：P1 只有健康检查；录音上传/列表/详情/播放属于 P2。
2. **演示数据无音频文件**：seed 的 `file_path` 指向 `demo/seed-not-audio.mp3`，P2 打开详情播放会得到 404；P6 补充验收音频或在 P2 联调时替换。
3. **数据库级长度/枚举 CHECK 缺失**：依赖 P2 起的 service 校验；若后续要求数据库强约束，需新开迁移并评估 Prisma 漂移。
4. **前端 bundle 偏大**：AntD + React Router 全量引入导致 805 KB；P6 可按页面动态 import 拆包。
5. **合并提交信息有编码问题**：通过 PowerShell 调用 GitHub API 创建 PR/合并时，squash 提交标题中的中文被写成 `?`；代码、PR 描述与 CI 均正常，PR 标题已修复。为避免改写受保护的 `dev` 历史，未对已合并提交做 force push。

## 6. 下一步（P2）

- `POST /api/v1/recordings`：multipart、扩展名/MIME/magic bytes、200 MB 限制、原子落盘；
- `GET /api/v1/recordings`：游标分页、状态筛选；
- `GET /api/v1/recordings/:id`、`DELETE`、`GET .../audio`（Range 206/416）；
- 前端上传面板、录音列表、详情页、播放器与删除确认；
- 测试 AC-02、AC-03、AC-07 与 Range 行为。