# LearnFlow

面向大学生的课堂录音学习工具：上传音频 → 异步 ASR 转写 → LLM 抽取知识点/待办/复习卡片 → 阅读、定位播放、勾选与自评。

MVP 为单用户、本机运行；音频、转写与学习内容默认保存在本机 `storage/` 与 `data/`。

## 当前进度

**v0.1.0 发布准备完成**（2026-12-15）：P0～P6 全部阶段完成，`dev` 通过全量门禁（`install --frozen-lockfile` / `typecheck` / `lint` / `build` / 测试）。发布说明见 [`CHANGELOG.md`](CHANGELOG.md)，`dev → main` 发布合并、`v0.1.0` tag 与 `main → dev` 回同步由仓库负责人执行。

- **功能范围**：录音上传与 Range 播放、异步 ASR 转写（含可选 FFmpeg 预处理）、LLM 结构化、知识点编辑/排序/乐观锁、待办勾选、卡片自评、失败重试与重启恢复、安全硬化；
- **验收**：AC-01～AC-09、AC-12 由 `apps/server/src/__tests__/acceptance.suite.test.ts` 统一回归，手工清单见 [`docs/acceptance.md`](docs/acceptance.md)；
- **未纳入本版**：转写搜索（AC-10）、待办/卡片增删改、上传取消、10,000 条压测，均延后到 v0.2。

排期与偏差见 [`docs/developments.md`](docs/developments.md)，各阶段实施记录见 [`p1-foundation.md`](docs/implementation/p1-foundation.md)、[`p2-recording.md`](docs/implementation/p2-recording.md)、[`p3-transcription.md`](docs/implementation/p3-transcription.md)、[`p3-5-audio-preprocess.md`](docs/implementation/p3-5-audio-preprocess.md)、[`p4-learning-content.md`](docs/implementation/p4-learning-content.md)、[`p5-editing-hardening.md`](docs/implementation/p5-editing-hardening.md)。

## 环境要求

| 项      | 版本                                 |
| ------- | ------------------------------------ |
| Node.js | `>=22.12.0`（本机验证 24.17.0）      |
| pnpm    | `11.9.0`（由 `packageManager` 固定） |
| 终端    | Windows Terminal + PowerShell        |
| 编辑器  | Trae                                 |

不要混用 npm/yarn，不要提交 `package-lock.json`。

## 快速开始

在仓库根目录执行：

```powershell
pnpm install

Copy-Item apps/server/.env.example apps/server/.env
Copy-Item apps/web/.env.example apps/web/.env

# 生成 Prisma Client 并构建 shared：db:* / dev / test 之外的第一步需要它们，
# 否则干净克隆执行 db:seed 会报「找不到 src/generated/prisma」或 shared/dist。
pnpm db:generate
pnpm build

pnpm db:migrate
pnpm db:seed

pnpm dev
```

启动后：

- 前端：<http://localhost:5173>
- 后端健康检查：<http://127.0.0.1:3000/api/v1/health>，返回 `{ "data": { "status": "ok", "uptimeSeconds": <数字>, "db": "ok" } }`
- 前端通过 Vite 代理访问 `/api/v1`，开发时不需要额外配置 CORS。

`pnpm dev` 会先构建 `packages/shared`，再并行启动 shared 监听、server（Node `--watch` + `tsx`）与 web（Vite）。

> 未复制 `.env` 也能启动：`DATABASE_URL` 默认解析到仓库根目录 `data/learnflow.db`，`UPLOAD_DIR` 默认解析到 `storage/`。复制模板便于后续配置 ASR/LLM。

> `pnpm db:seed` 写入的演示录音自带一条 52 秒的占位 WAV（seed 时生成，不进仓库），用于验证详情页播放与分段定位；真实 ASR/LLM 结果需要用你自己的音频上传。

## 常用脚本

| 命令                                                              | 说明                                        |
| ----------------------------------------------------------------- | ------------------------------------------- |
| `pnpm dev`                                                        | 构建 shared 后并行启动前后端与 shared 监听  |
| `pnpm build`                                                      | 按依赖顺序构建全部 workspace                |
| `pnpm typecheck`                                                  | 先构建 shared，再做全量 TypeScript 检查     |
| `pnpm lint`                                                       | ESLint 检查                                 |
| `pnpm test`                                                       | 运行各包 Vitest 测试（当前 238 个）         |
| `pnpm db:generate`                                                | 生成 Prisma Client                          |
| `pnpm db:migrate`                                                 | 应用已提交的迁移（`prisma migrate deploy`） |
| `pnpm db:seed`                                                    | 写入幂等演示数据                            |
| `pnpm db:reset`                                                   | **清空数据库并重放迁移**，仅本地使用        |
| `pnpm format` / `pnpm format:check`                               | Prettier 写入 / 检查                        |
| `pnpm --filter @learnflow/web dev`                                | 只启动前端                                  |
| `pnpm --filter @learnflow/server dev`                             | 只启动后端                                  |
| `pnpm --filter @learnflow/server db:seed`                         | 只执行 seed                                 |
| `pnpm --filter @learnflow/server db:migrate:dev -- --name <name>` | 开发期修改 schema 后生成新迁移              |

## 目录结构

```text
LearnFlow/
├─ apps/
│  ├─ web/                  # React + Vite + AntD + TailwindCSS + TanStack Query
│  │  └─ src/
│  │     ├─ api/            # 接口函数
│  │     ├─ components/     # 播放器、空态、错误态、处理状态等通用组件
│  │     ├─ features/       # upload / recordings / transcript / knowledge / todo / review 业务组件
│  │     ├─ hooks/          # useRecordings、useTranscript、useLearningContent、useAudioPlayer、usePolling
│  │     ├─ layouts/        # 应用布局
│  │     ├─ lib/            # HTTP、错误码中文映射、格式化
│  │     ├─ pages/          # 列表页、详情页、404
│  │     ├─ router.tsx      # 路由
│  │     └─ theme.ts        # AntD 主题
│  └─ server/
│     ├─ prisma/            # schema、migrations、seed 入口
│     ├─ prisma.config.ts   # Prisma CLI 配置（数据源、迁移、seed）
│     └─ src/
│        ├─ config/         # 环境变量与路径解析
│        ├─ db/             # Prisma 客户端、迁移测试、seed 实现
│        ├─ lib/            # AppError、日志、multipart、文件类型、Range、分页、抽取切窗/Schema
│        ├─ middleware/     # requestId、CORS、错误处理、请求日志、上传接收
│        ├─ providers/      # ASR / LLM 适配层（Mock 与 OpenAI 兼容）
│        ├─ repositories/   # 唯一接触 Prisma 的数据访问层
│        ├─ routes/         # 只做参数校验与调用 service
│        └─ services/       # 录音生命周期、转写编排、结构化抽取、学习内容、演示音频生成
├─ packages/
│  └─ shared/               # 前后端共享 DTO、错误码、枚举、上限
├─ docs/
│  ├─ adr/                  # 架构决策记录
│  ├─ implementation/       # 各阶段实施记录与截图
│  ├─ requirements/         # 需求规格、DFD、ER 图
│  └─ prototype/            # 界面原型
├─ storage/                 # 上传音频（gitignore）
└─ data/                    # SQLite 文件（gitignore）
```

## P1 数据层与接口约定

- **主键**：应用生成 UUID v7 字符串（`uuid` 的 `v7()`）；不使用自增整数。
- **字段命名**：数据库 `snake_case`，接口 DTO `camelCase`；时间统一 UTC，接口返回 ISO 8601。
- **枚举**：数据库存字符串，取值由 `packages/shared` 的联合类型约束，便于后续迁移 MySQL。
- **访问约束**：路由不写业务；外部调用只放 `providers/`；Prisma 只出现在 `repositories/` 与 `db/`。
- **错误体**：失败统一 `{ error: { code, message, details? } }`；错误码与 HTTP 状态映射在 `packages/shared/src/errors.ts`。
- **成功体**：`{ data }`，列表可附 `{ meta: { nextCursor, hasMore } }`。
- **迁移**：`apps/server/prisma/migrations/<timestamp>_0001_init`，只追加、不改已应用迁移。
- **seed**：固定 ID 写入一条演示录音/转写/知识点/待办/卡片，重复执行不重复写入；同时校验并补齐演示音频（`recordings/<id>/original.wav`）。
- **生成客户端**：`apps/server/src/generated/prisma` 不入库，由 `prisma generate` 重建（`typecheck` / `build` / `test` / `dev` 前自动执行）。

## P2 录音 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/v1/recordings` | multipart：`title`、`language`、`audio`；201 |
| GET | `/api/v1/recordings` | `status`、`cursor`、`limit`；返回 `{ data, meta }` |
| GET | `/api/v1/recordings/:id` | 详情；不返回服务端文件路径 |
| DELETE | `/api/v1/recordings/:id` | 204，级联删除 DB 数据与音频目录 |
| GET | `/api/v1/recordings/:id/audio` | 音频流；支持单段 Range（200/206/416） |

上传约定：

- 支持 mp3 / m4a / wav / webm，单文件 ≤200 MB；扩展名、MIME、magic bytes 三者必须一致；
- 文件先写 `storage/tmp/`，校验通过后原子移动到 `storage/recordings/{id}/original.{ext}`；
- 413/415 不产生数据库记录，临时文件会被清理；
- 上传阶段 `durationMs=0`（未知），详情页用浏览器音频元数据回显；服务端时长回填尚未实现（见 P3 偏差记录）。

## P4 学习内容 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/v1/recordings/:id/knowledge-points` | 知识点列表；录音不存在 404，尚无内容返回 `[]` |
| GET | `/api/v1/recordings/:id/todos` | 待办列表；`status=pending\|completed` 可选 |
| GET | `/api/v1/recordings/:id/flashcards` | 卡片列表；`reviewState` 可选 |
| PATCH | `/api/v1/todos/:id` | `{ status }` 切换勾选，重复提交幂等 |
| POST | `/api/v1/flashcards/:id/reviews` | `{ rating }` 为 `known\|fuzzy\|unknown`，复习次数递增 |
| POST | `/api/v1/recordings/:id/retry` | 兼容无 body；可传 `{ stage }`，按 `failed_stage` 重试转写或结构化 |

## P5 知识点编辑 API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PATCH | `/api/v1/knowledge-points/:id` | 编辑标题/内容；支持 `expectedUpdatedAt` 乐观锁冲突检测 |
| PATCH | `/api/v1/knowledge-points/:id/reorder` | `{ direction }` 上移/下移排序 |

结构化链路：

- 转写成功自动进入 `structuring`，按 6000 字 / 60 段切窗调用 LLM，窗口重叠 2 段；
- 提示词版本 `extract-v1`，转写内容作为不可信数据只进入 user 消息；
- 输出必须通过 JSON 解析与 Schema 校验；来源分段不属于当前转写时置空并告警；
- 三类内容与 `ready` 状态在同一事务提交，失败不产生半成品；
- 默认 `LLM_PROVIDER=mock`；真实调用使用 OpenAI 兼容接口，密钥只从服务端环境变量读取。

## 数据与密钥

- 真实 `.env` 永不入库；只提交 `.env.example`。
- ASR / LLM 密钥只从服务端 `process.env` 读取，不进入前端 bundle、日志与错误响应。
- `storage/`、`data/`、`*.db` 均被 gitignore。
- 日志为 JSON 结构化输出，记录 requestId/method/path/status/durationMs；不记录音频、转写全文或卡片内容。
- MVP 只绑定 `127.0.0.1`，不做公网部署；任何公网暴露前必须先补鉴权。

## 测试与质量门禁

```powershell
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

- 共享契约测试：错误码映射、状态枚举、音频上限、抽取上限、错误体识别；
- 数据库测试：空库迁移 → seed → 重复 seed 幂等 → 查询 → 删除知识点置空来源 → 删除录音级联清理；
- HTTP 测试：健康检查、requestId 透传、404、非法 JSON、CORS 白名单；
- 录音 API 测试：上传/列表/详情/删除、415/413 与临时文件清理、游标分页与状态筛选、Range 206/416、删除级联；
- 转写与结构化测试：ASR/LLM provider、状态机、队列、自动重试、转写分段校验、提示词安全边界、Schema 校验、切窗去重、事务回滚、内容 API、按阶段重试；
- P4 验收：AC-01（10 分钟 WAV 完整链路）、AC-05（非法 LLM 输出与重试）、AC-09（待办勾选与卡片自评）；
- P5 验收：知识点编辑/排序、乐观锁冲突、手动编辑覆盖保护、安全响应头、路径穿越回归、重启恢复、AC-02～AC-09/AC-12 回归（12 个用例）；
- P6 验收：`acceptance.suite.test.ts` 单实例顺序回归 AC-01～AC-09、AC-12（13 个用例）；`demo-audio.test.ts` 保证 seed 演示录音可播放、可 Range 切分；
- 工具单测：Range 解析、音频扩展名/MIME/magic bytes 识别、文件名清洗；
- 前端页面验证：本机启动 `pnpm dev` 后，在 <http://localhost:5173> 走通上传、转写阅读、知识点编辑/排序、待办勾选、卡片翻面与自评；截图见各阶段实施记录。

当前规模：服务端 232 个测试、共享契约 6 个测试，共 238 个。

发布前完整验收流程见 [`docs/acceptance.md`](docs/acceptance.md)。

## 分支与提交

- `main` 只保留可发布版本；`dev` 为集成分支；
- 功能/修复/杂项从 `dev` 切出，PR 回 `dev`，Squash merge；
- 禁止直接向 `main`、`dev` 提交与 force push；
- 提交信息使用 Conventional Commits，例如 `feat(recording): 支持音频上传与建档`。

P1 已通过 [PR #2](https://github.com/dinosuar-bro/LearnFlow/pull/2) 以 Squash 方式合入 `origin/dev`，合并提交 `2d88186`，CI 通过。P2 后端通过 [PR #5](https://github.com/dinosuar-bro/LearnFlow/pull/5) 合入 `dev`（`a36184b`），前端与文档通过 [PR #6](https://github.com/dinosuar-bro/LearnFlow/pull/6) 合入（`fe65b6e`），并已在 `dev` 打 `v0.1.0-m1` tag。P3 通过 PR #8、#9、#10 按顺序合入 `dev`；P4 通过 PR #11（`learning-content-ui`）、P5 通过 PR #12（`error-retry-hardening`）合入 `dev`。P6 的验收套件与发布分支以 PR 合入 `dev` 后，再执行 `dev → main` 发布合并并打 `v0.1.0` tag。后续功能分支从最新 `dev` 切出。

## 相关文档

- [P1 实施记录](docs/implementation/p1-foundation.md)
- [P2 实施记录](docs/implementation/p2-recording.md)
- [P3 实施记录](docs/implementation/p3-transcription.md)
- [P4 实施记录](docs/implementation/p4-learning-content.md)
- [P5 实施记录](docs/implementation/p5-editing-hardening.md)
- [P6 验收清单](docs/acceptance.md)
- [更新日志](CHANGELOG.md)
- [三周 MVP 开发计划](docs/developments.md)
- [软件需求规格说明书](docs/requirements/03-软件需求规格说明书.md)
- [ER 图与数据模型](docs/requirements/02-ER图.md)
- [数据流图](docs/requirements/01-数据流图.md)
- [MVP 决策记录](docs/adr/0001-mvp-decisions.md)
