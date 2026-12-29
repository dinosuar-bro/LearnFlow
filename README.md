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

# 生成 Prisma Client 并构建 shared：db:* / dev / test 之外的第一步需要它们。
pnpm db:generate
pnpm build

pnpm db:migrate

pnpm dev
```

启动后：

- 前端：<http://localhost:5173>
- 后端健康检查：<http://127.0.0.1:3000/api/v1/health>，返回 `{ "data": { "status": "ok", "uptimeSeconds": <数字>, "db": "ok" } }`
- 前端通过 Vite 代理访问 `/api/v1`，开发时不需要额外配置 CORS。

`pnpm dev` 会先构建 `packages/shared`，再并行启动 shared 监听、server（Node `--watch` + `tsx`）与 web（Vite）。

> 未复制 `.env` 也能启动：`DATABASE_URL` 默认解析到仓库根目录 `data/learnflow.db`，`UPLOAD_DIR` 默认解析到 `storage/`。复制模板便于后续配置 ASR/LLM。

> 新库迁移后**录音列表是空的**：仓库不写入任何演示/示例录音，第一次打开看到空态即正常，点「上传录音」即可开始。
> `pnpm db:seed` 现在只用于清理旧版本留下的演示数据（见下方「常见问题」），新装环境不必执行。

## 模型服务与 API 配置

> **重要：本项目不提供、也不代购任何模型服务。**
> 语音转写（ASR）和内容整理（LLM）都通过 OpenAI 兼容协议调用**你自己的第三方账号**，费用、额度、数据合规由你自己的账号承担。
> 仓库里没有任何内置密钥，未配置时会使用 Mock（返回固定夹具），功能链路可跑通，但不会产生真实内容。

### 默认行为

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `ASR_PROVIDER` | `mock` | `mock` 用固定转写夹具；`openai-compatible` 才真实调用 |
| `LLM_PROVIDER` | `mock` | `mock` 用固定结构化结果；`openai-compatible` 才真实调用 |
| `AUDIO_PROVIDER` | `none` | 审计音频预处理；`local-ffmpeg` 才转码/降噪/切分 |

**只想先看界面**：保持三个都填 `mock`，按快速开始跑即可，不需要任何密钥。

### 推荐：在网页里配置（不用改 .env、不用重启）

1. 打开 <http://localhost:5173>，点页头右上角**「模型配置」**（演示模式横幅里的「去配置模型」是同一个入口）；
2. 对「内容整理」和「语音转写」分别：切到**真实调用** → 选供应商预设或填接口地址 → **粘贴 API 密钥** → 填/选模型名；
3. 点**「保存并测试连接」**：保存后立即生效（之后上传的录音就用新配置），并自动真调一次供应商验证密钥；
4. 弹窗里每个 provider 也有单独的**「测试连接」**，只验证当前填写内容、不保存。

几条与安全相关的设计：

- 密钥输入框是密码框，**只显示圆点**，不提供「查看明文」；页面上只会出现打码后的尾号（如 `sk-****1234`）；
- 密钥只存在本机后端，接口**只返回打码值**（响应带 `Cache-Control: no-store`），不会进入前端 bundle、日志或错误响应；
- 落盘位置是 `data/runtime-settings.json`（`data/` 已在 `.gitignore` 中，文件权限 0600），**不会改写你的 `.env`**；
- 保存过的字段优先级高于 `.env`；没填的项继续沿用 `.env`。想全部回退，点弹窗左下角**「恢复为 .env 配置」**。

> 若保存时提示「配置已在本次运行中生效，但写入文件失败」，说明该文件不可写（目录只读等）：
> 当前进程仍会用新配置，但重启后会丢失，请改用下面的 `.env` 方式。

### 备选：写进 `.env`

不方便用界面时（例如只想用命令行部署），`.env` 仍然是完整可用的配置来源。
注意后端**只在启动时读取 `.env`**，改完需要重启 `pnpm dev`。

### 配置真实 ASR

任何兼容 `POST {ASR_BASE_URL}/audio/transcriptions`（multipart，`response_format=verbose_json`）的服务都能用。

```dotenv
ASR_PROVIDER=openai-compatible
ASR_BASE_URL=https://你的服务商地址/v1
ASR_API_KEY=你的密钥
ASR_MODEL=你的语音模型名
ASR_TIMEOUT_MS=600000
```

说明：

- 服务会带上 `file`、`model`、`language`、`response_format=verbose_json` 四个字段；
- 返回里**有 `segments`** 时按分段入库，用于「点击时间戳定位播放」；
- 返回里**只有 `text` 没有 `segments`**（部分语音模型如此，如 SiliconFlow 的 SenseVoiceSmall）时，服务会自动把全文包装成一条「全时段分段」（`startMs=0, endMs=0`）入库，**链路照常走通**：转写全文可读、知识点/待办/卡片正常抽取；只是这种记录只有一个分段，时间戳固定在 `00:00`，无法按句定位播放；
- 408/429/5xx 会自动重试（上限 3 次），其余 4xx 视为请求本身有问题、不重试。

### 配置真实 LLM

任何兼容 `POST {LLM_BASE_URL}/chat/completions`（`response_format: json_object`）的服务都能用。

```dotenv
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://你的服务商地址/v1
LLM_API_KEY=你的密钥
LLM_MODEL=你的对话模型名
LLM_TIMEOUT_MS=120000
```

说明：

- 提示词要求模型**直接返回 JSON 对象**；输出会经过 JSON Schema 校验，缺字段或多余文本一律判为失败，可在界面点「重试整理」；
- 模型必须支持 `response_format: { type: "json_object" }`，否则会持续失败；
- 默认温度 0.2，追求稳定而非多样性；
- **SiliconFlow 专属**：另有两个可选变量（`LLM_THINKING_ENABLED`、`LLM_REASONING_EFFORT`）。只有当 `LLM_BASE_URL` 域名属于 SiliconFlow 时才会下发这两个扩展字段，其他供应商不会被塞入未知参数；结构化抽取建议保持 `LLM_THINKING_ENABLED=false` 以降低延迟与 token 消耗。

### 以 DeepSeek 为例

```dotenv
ASR_PROVIDER=mock          # DeepSeek 暂不提供语音转写，ASR 用 Mock 或另配其他服务
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.deepseek.com
LLM_API_KEY=sk-你的密钥
LLM_MODEL=deepseek-chat
```

### 以 SiliconFlow 为例

```dotenv
ASR_PROVIDER=openai-compatible
ASR_BASE_URL=https://api.siliconflow.cn/v1
ASR_API_KEY=你的密钥
ASR_MODEL=FunAudioLLM/SenseVoiceSmall

LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.siliconflow.cn/v1
LLM_API_KEY=你的密钥
LLM_MODEL=deepseek-ai/DeepSeek-V4-Flash
LLM_THINKING_ENABLED=false
```

> 模型名以上述平台当期可用的清单为准，本文只演示字段位置。SenseVoiceSmall 只返回全文、不返回分段，服务会自动兜底成单条全时段分段：转写、知识点、待办、卡片全部正常，只是没有按句定位播放。需要逐句定位时改用返回 `segments` 的语音模型。

### 配置检查清单

- [ ] `.env` 没有被提交（`.gitignore` 已忽略，只提交 `.env.example`）；
- [ ] 用网页「模型配置」保存的配置**立即生效**，不需要重启；只有改 `.env` 才需要重启 `pnpm dev`（后端只在启动时读取）；
- [ ] `ASR_PROVIDER` / `LLM_PROVIDER` 改成 `openai-compatible` 时，`*_BASE_URL` / `*_API_KEY` / `*_MODEL` 三项必须都非空，否则启动直接报错（不会静默退化）；
- [ ] 界面里点过「测试连接」并通过，再上传一条真人讲解的音频验证端到端；
- [ ] 上传一条真人讲解的音频，等状态变「已完成」，知识点与卡片有真实内容，即说明两个 provider 都通了；
- [ ] 密钥只放在 `apps/server/.env` 或 `data/runtime-settings.json`，不会进入前端 bundle、日志与错误响应。

### 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| 启动报「必须配置 LLM_API_KEY」 | 选了 `openai-compatible` 但缺键；补齐或改回 `mock` |
| 网页保存提示「写入文件失败」 | `data/runtime-settings.json` 不可写；当前进程仍生效，但重启会丢失，请改用 `.env` |
| 测试连接提示「鉴权失败」 | 供应商返回 401/403/402：核对密钥、余额与是否开通了该模型；括号里的供应商原文最关键（`Token is invalid.` 是密钥问题，`Illegal operation.` 多半是拿对话模型调语音接口，检查模型名） |
| 测试连接提示「找不到这个模型名」 | 模型名写错；对照供应商控制台的模型列表 |
| 测试连接提示「接口地址不正确」 | 404：地址多/少了路径，注意是否应带 `/v1` |
| 测试连接提示「返回的 JSON 缺少必需字段」 | 模型回了 JSON 但少了 `knowledgePoints`/`todos`/`flashcards`；换指令遵循更好的模型 |
| 测试连接成功但提示「本次是纯文本」 | 模型没按约定回 JSON，连接本身没问题；整理时会以转写原文生成要点 |
| 转写失败、错误码 `ASR_FAILED` | 密钥/额度/模型名不对，或供应商 4xx；查后端日志 |
| 整理失败、错误码 `LLM_FAILED` | 模型回了 JSON 但缺字段或类型不对；点「重试整理」，或换指令遵循更好的模型。只回纯文本不算失败，会自动降级 |
| 转写有文本但只有一个 `00:00` 分段 | 该 ASR 模型不返回分段，服务已自动兜底成单条全时段分段；要按句定位请换返回 `segments` 的模型 |
| 想清除真实调用痕迹 | 网页里点「恢复为 .env 配置」，或把两个 `*_PROVIDER` 改回 `mock` 后重启 |

## 常用脚本

| 命令                                                              | 说明                                        |
| ----------------------------------------------------------------- | ------------------------------------------- |
| `pnpm dev`                                                        | 构建 shared 后并行启动前后端与 shared 监听  |
| `pnpm build`                                                      | 按依赖顺序构建全部 workspace                |
| `pnpm typecheck`                                                  | 先构建 shared，再做全量 TypeScript 检查     |
| `pnpm lint`                                                       | ESLint 检查                                 |
| `pnpm test`                                                       | 运行各包 Vitest 测试（当前 247 个）         |
| `pnpm db:generate`                                                | 生成 Prisma Client                          |
| `pnpm db:migrate`                                                 | 应用已提交的迁移（`prisma migrate deploy`） |
| `pnpm db:seed`                                                    | 清理旧版本遗留的演示数据（幂等，新库无需执行） |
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
│        └─ services/       # 录音生命周期、转写编排、结构化抽取、学习内容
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
- **seed**：删除早期版本写入的固定 ID 演示录音（级联清理转写/知识点/待办/卡片）及其音频目录，重复执行无副作用；迁移本身不写入任何业务数据。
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
- 数据库测试：空库迁移后无任何录音 → 建录音查询 → 删除知识点置空来源 → 删除录音级联清理；seed 清理历史演示数据且幂等；
- HTTP 测试：健康检查、requestId 透传、404、非法 JSON、CORS 白名单；
- 录音 API 测试：上传/列表/详情/删除、415/413 与临时文件清理、游标分页与状态筛选、Range 206/416、删除级联；
- 转写与结构化测试：ASR/LLM provider、状态机、队列、自动重试、转写分段校验、提示词安全边界、Schema 校验、切窗去重、事务回滚、内容 API、按阶段重试；
- P4 验收：AC-01（10 分钟 WAV 完整链路）、AC-05（非法 LLM 输出与重试）、AC-09（待办勾选与卡片自评）；
- P5 验收：知识点编辑/排序、乐观锁冲突、手动编辑覆盖保护、安全响应头、路径穿越回归、重启恢复、AC-02～AC-09/AC-12 回归（12 个用例）；
- P6 验收：`acceptance.suite.test.ts` 单实例顺序回归 AC-01～AC-09、AC-12（13 个用例）；
- 工具单测：Range 解析、音频扩展名/MIME/magic bytes 识别、文件名清洗；
- 前端页面验证：本机启动 `pnpm dev` 后，在 <http://localhost:5173> 走通上传、转写阅读、知识点编辑/排序、待办勾选、卡片翻面与自评；截图见各阶段实施记录。

当前规模：服务端 241 个测试、共享契约 6 个测试，共 247 个。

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
