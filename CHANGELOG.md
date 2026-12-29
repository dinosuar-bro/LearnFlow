# 更新日志

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### 新增

- **网页内配置模型 API**：页头「模型配置」进入弹窗，粘贴供应商 API 密钥即可，不用改 `apps/server/.env`、不用重启。
  - 内容整理（LLM）与语音转写（ASR）分开配置，各自可「测试连接」；保存后自动真调一次验证密钥。
  - 密钥为密码框输入，界面只回显打码尾号（`sk-****1234`）；接口只返回打码值且响应带 `Cache-Control: no-store`。
  - 保存写入 `data/runtime-settings.json`（0600、已 gitignore），**不改写 `.env`**；可一键「恢复为 .env 配置」。
  - 常用供应商预设（SiliconFlow / DeepSeek / Moonshot / 阿里云百炼 / OpenAI / Groq），地址粘成 `.../chat/completions` 时自动纠正。
  - 未填密钥直接保存会就地报错；连通性测试把 401 / 模型不存在 / 地址错误 / 返回结构不对分开提示，并在括号里附上供应商原文。
- `GET/PUT/DELETE /api/v1/settings`、`POST /api/v1/settings/test`；`/api/v1/health` 的 `providers` 改为实时反映当前配置。
- 新增 `RUNTIME_SETTINGS_PATH` 环境变量覆盖运行期配置文件位置。

### 变更

- **新库不再写入演示数据**：`pnpm db:seed` 改为「清理」动作——删除早期版本写入的 `[演示] 操作系统：进程与线程` 录音（级联清理转写/知识点/待办/卡片）及其音频目录，重复执行无副作用。新克隆执行 `db:migrate` 后录音列表即为空，第一次使用从上传开始。
- 删除 `services/demo-audio.ts` 与 `demo-audio.test.ts`；数据库迁移测试改用自建测试录音，并断言「迁移后 0 条录音」。
- 页头常驻模型状态标签（演示模式 / 配置待补全 / 真实模型）；演示模式横幅改为引导到「去配置模型」，不再让人去改 `.env`。
- 保存配置后 provider 立即重建，**新建任务**使用新配置；进行中的任务沿用旧实例，避免会话中途换密钥。
- ASR 适配器在 HTTP 错误时读取供应商返回的短原因（用于区分密钥无效与模型不存在），仍不写入日志原文。
- **不再强求模型只回 JSON**：模型回复带代码围栏或前后说明时自动截取其中的 JSON；只回一段纯文本时，
  内容整理改为以转写原文降级生成要点（知识点 1 条、卡片按分段切、待办留空），不再整条失败；
  连通性测试也不再把纯文本判为「连接失败」，只有 JSON 缺字段才算失败。
- LLM/ASR 适配器能从 OpenAI 风格 `error.message` 与 SiliconFlow 顶层 `message` 中读出供应商原文，
  连通性测试把状态码与原文一起展示，避免把 403「Illegal operation」（用对话模型调语音接口）误报成密钥问题。
- 配置卡片的能力提醒（如 SenseVoiceSmall 不返回时间戳）改为按**模型名**命中才显示，换模型自动收起。

## [0.1.0] - 2026-12-15

首个 MVP 版本：上传课堂录音 → 异步 ASR 转写 → LLM 结构化出知识点/待办/复习卡片 → 阅读、定位播放、编辑与自评。

### 新增

- **录音生命周期**：上传（mp3 / m4a / wav / webm，单文件 ≤200 MB，按 magic bytes 真实校验）、列表游标分页、详情、删除（级联清理数据库与磁盘文件）。
- **音频播放**：`GET /recordings/:id/audio` 支持 HTTP Range（200 / 206 / 416），转写分段点击可定位播放。
- **异步转写**：上传即返回 201，后台队列串行处理；状态机 `uploaded → transcribing → transcribed → structuring → ready / failed`；ASR 自动重试（上限 3 次）与按阶段手动重试。
- **音频预处理（可选）**：`AUDIO_PROVIDER=local-ffmpeg` 时转码为 ASR 友好格式、高通 + `afftdn` 降噪、按静音切分并合并多段转写。
- **LLM 结构化**：按 6000 字 / 60 段切窗（重叠 2 段）调用，提示词版本 `extract-v1`；输出经 JSON Schema 校验，三类内容与 `ready` 状态在同一事务提交，失败不落半成品。
- **学习内容**：知识点（编辑、上移/下移排序、手动编辑标记）、待办（勾选、按状态筛选）、复习卡片（翻面、三档自评、复习次数）。
- **编辑保护**：知识点 PATCH 支持 `expectedUpdatedAt` 乐观锁（冲突 409）；重新整理前若存在手动编辑需 `force: true` 并在前端二次确认。
- **失败与恢复**：按 `failed_stage` 区分横幅文案与重试按钮，错误码映射中文提示；进程重启后中断任务标记 `error_code=INTERRUPTED` 并可重试。
- **健康检查**：`GET /api/v1/health` 返回 `status` / `uptimeSeconds` / `db`，数据库不可用时 503。
- **演示数据**：`pnpm db:seed` 幂等写入一条可播放的演示录音（含转写、知识点、待办、卡片），音频在 seed 时生成、不入库。
- **验收套件**：`apps/server/src/__tests__/acceptance.suite.test.ts` 单实例顺序回归 AC-01～AC-09、AC-12，另有 `demo-audio.test.ts` 保证 seed 录音可播放；手工清单见 [`docs/acceptance.md`](docs/acceptance.md)。

### 安全

- 统一错误体 `{ error: { code, message, details? } }`，不向前端返回异常栈或绝对路径。
- 安全响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、CORP，并关闭 `X-Powered-By`。
- 路径穿越防护：数据库中的音频相对路径必须落在 `UPLOAD_DIR` 内。
- 日志白名单 + 脱敏（Bearer、API Key、`sk-` 前缀、URL 参数、本地绝对路径）；密钥只从服务端 `process.env` 读取。
- `pnpm audit --prod` 通过 overrides 修复 2 个 high，无已知漏洞。

### 已知限制

- 单用户、本机运行，无鉴权；只绑定 `127.0.0.1`，不适用于公网部署。
- 无转写关键词搜索（AC-10）、无待办/卡片增删改、无上传取消；10,000 条压测延后到 v0.2。
- 前端无自动化交互测试，界面交互依赖人工验收；可自动化的 12 项已用无头浏览器验证（见 `docs/acceptance.md` 第 6 节）。
- 进程重启恢复仅支持单实例；恢复后不自动重跑，需手动重试。
- **本项目不提供模型服务**：真实 ASR / LLM 需使用者自行配置第三方账号密钥，详见 README「模型服务与 API 配置」；未配置时使用 Mock provider，链路可跑通但内容为固定夹具。
- 对只返回全文、不含分段的语音模型，服务会自动兜底成单条全时段分段，转写与结构化照常进行。

## 版本索引

| 版本        | 说明                                   |
| ----------- | -------------------------------------- |
| `v0.1.0`    | 首个 MVP 版本（P0～P6）                |
| `v0.1.0-m2` | 内部演示版本：合入 P3～P5 功能         |
| `v0.1.0-m1` | 内部里程碑：P1～P2 骨架与录音上传/播放 |

[0.1.0]: https://github.com/dinosuar-bro/LearnFlow/compare/v0.1.0-m2...v0.1.0
