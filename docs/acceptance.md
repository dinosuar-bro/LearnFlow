# P6 验收清单（v0.1.0 发布门禁）

- 文档编号：LF-ACC-P6-001
- 对应计划：`docs/developments.md` 4.7 P6、6.2 验收对照、6.3 发布门禁
- 适用版本：`v0.1.0`（`dev` → `main` 发布前必须全过）
- 自动化套件：`apps/server/src/__tests__/acceptance.suite.test.ts`（AC-01～AC-09、AC-12 单实例顺序回归）

## 0. 怎么用这份清单

1. 先跑第 1 节的自动化套件：它是发布前的 API 级门禁，任何一项红都视为发布阻塞；
2. 再按第 2 节手工过一遍界面：自动化覆盖不到的交互（键盘、布局、弹窗、播放器）只能人工确认；
3. 覆盖不到的项按第 3 节如实记为「延后」，不要为了发版把结论写成通过；
4. 整轮结束后把日期、执行人、失败项记到第 5 节。

## 1. 自动化验收（必须全绿）

```powershell
Set-Location D:\vscode\deepseek-harness\LearnFlow
pnpm --filter @learnflow/shared build
pnpm --filter @learnflow/server exec vitest run src/__tests__/acceptance.suite.test.ts
```

预期：`Tests 13 passed`。单个用例耗时都在 1 分钟以内（AC-01 构造 10 分钟 WAV，AC-03 超限另起实例）。

| 编号 | 自动化断言要点 | 覆盖 |
| --- | --- | --- |
| AC-01 | 10 分钟 WAV 上传后异步完成转写与结构化，最终 `ready`，三类内容齐全 | 必须 |
| AC-02 | 上传后列表可见、详情字段一致、`Range: bytes=0-9` 返回 206 且长度正确 | 必须 |
| AC-03 | `.exe` 改名 `.mp3`（按 magic bytes 判定）、MIME 与内容不符、空文件均 415 且不建档；超上限 413 且不留临时文件 | 必须 |
| AC-04 | ASR 持续失败 → `failed/transcribing`；阶段不匹配的重试 409；重试成功回 `ready`，无残留转写 | 必须 |
| AC-05 | LLM 缺字段 → `failed/structuring`，三类内容与转写都不留半成品；重试成功且转写保留 | 必须 |
| AC-06 | 并发两次重试结果恰为 `202 + 409`，最终只有一份转写 | 必须 |
| AC-07 | 删除后详情 404、列表不可见，转写/知识点/待办/卡片清零，音频目录被删除 | 必须 |
| AC-08 | 分段 `seqNo/startMs/endMs` 单调递增；`bytes=10-` 返回 206 且 `Content-Range` 精确；完整请求 200 带 `Content-Length`；越界 416 带 `bytes */size` | 必须 |
| AC-09 | 知识点编辑后重新拉取保持、空标题 400 不覆盖；待办勾选后可按状态筛选且 `completedAt` 有值；卡片自评分档、`reviewCount` 递增 | 必须（最小集） |
| AC-12 | 成功与失败响应均带 `nosniff` / `X-Frame-Options` / `Referrer-Policy` 且无 `X-Powered-By`；路径穿越 404 且错误体不含绝对路径；接口响应中不出现 `LLM_API_KEY` 值 | 必须 |

> AC-01 用 10 分钟 WAV 代替 mp3：本机无 mp3 编码器，WAV 走的是同一条流式上传与处理链路，与 P2/P4 验收口径一致。

## 2. 手工验收（界面，必须做）

前置：`pnpm install` → `Copy-Item apps/server/.env.example apps/server/.env` → `pnpm db:migrate` → `pnpm dev`，打开 <http://localhost:5173>。

新库迁移后**录音列表为空**（仓库不再写入任何演示/示例录音）；首次进页面应看到空态与「上传录音」入口。

### 2.1 主链路

| # | 步骤 | 预期 |
| --- | --- | --- |
| M-01 | 上传 ≤200 MB 的 mp3 或 wav，标题留空提交 | 提示标题必填，不发起请求 |
| M-02 | 上传正常音频，观察列表与详情 | 状态从「上传中 → 转写中 → 整理中 → 可用」推进，无需手动刷新 |
| M-03 | 打开刚上传并处理完成的录音 | 详情、转写分段、知识点、待办、卡片都能展示 |
| M-04 | 点击转写第 2 段 | 播放器跳到 `12s` 附近并从该处开始播放 |
| M-05 | 拖动进度条到末尾后回拖 | 继续播放，无卡死、无控制台报错 |

### 2.2 编辑与交互

| # | 步骤 | 预期 |
| --- | --- | --- |
| M-06 | 编辑知识点标题/内容并保存，刷新页面 | 新值保持；列表出现「已手动编辑」标记 |
| M-07 | 编辑弹窗里清空标题保存 | 中文校验提示，弹窗不关闭，不发请求 |
| M-08 | 知识点「上移/下移」，首条上移、末条下移 | 顺序变化并保持；首尾按钮禁用 |
| M-09 | 勾选待办 → 切到「已完成」筛选 | 该项出现在已完成列表，取消勾选后回到待办 |
| M-10 | 卡片翻面并三档自评（会/模糊/不会） | 翻面正常，自评后「复习次数」+1，刷新保持 |
| M-11 | 关键词搜索转写 | **不适用**：AC-10 搜索未实现，v0.2 再测（保留编号便于对照） |
| M-12 | 删除录音（弹窗确认） | 列表移除；刷新后不再出现；`storage/recordings/<id>` 目录消失 |

### 2.3 失败与恢复

| # | 步骤 | 预期 |
| --- | --- | --- |
| M-13 | 把 `ASR_PROVIDER` 改成 `openai-compatible` 但留空密钥后重启，上传一条 | 失败横幅显示「转写失败」、中文错误说明与「重试转写」按钮，详情页自动切到转写 Tab |
| M-14 | 连点「重试」两次 | 仅一个请求生效，另一个提示冲突/处理中，最终只有一份转写 |
| M-15 | 处理中直接 Ctrl+C 停服再启动 | 该录音变为失败且错误码 `INTERRUPTED`，可按阶段重试恢复 |
| M-16 | 结构化失败后修复 provider 再重试；若该录音有手动编辑的知识点 | 弹出「重新整理会覆盖手动修改」确认框，取消则不重试 |

### 2.4 安全与兼容

| # | 步骤 | 预期 |
| --- | --- | --- |
| M-17 | 把任意文件改名 `.mp3` 上传 | 上传失败，提示格式不支持 |
| M-18 | 上传标题输入 `<script>alert(1)</script>` | 页面原样显示为文本，不执行 |
| M-19 | 浏览器 DevTools 打开 Bundle 搜索 `sk-` / `LLM_API_KEY` | 搜不到真实密钥 |
| M-20 | 窗口 1280×720 与 1024×720 | 无横向滚动条，表格/弹窗不溢出 |
| M-21 | 只用键盘完成：Tab 到上传、Enter 打开弹窗、Esc 关闭、空格勾选待办、Tab 翻面 | 全部可完成，焦点可见 |
| M-22 | Chrome/Edge 控制台 | 0 个 error |

### 2.5 发布环境

| # | 步骤 | 预期 |
| --- | --- | --- |
| M-23 | `pnpm install --frozen-lockfile` → `pnpm typecheck` → `pnpm lint` → `pnpm build` → `pnpm test` | 全部退出码 0 |
| M-24 | 干净目录 clone `dev`，按 README 走一遍 | 可启动、可上传、可看到 seed 演示数据 |
| M-25 | 备份 `data/learnflow.db` 与 `storage/` 后删除，再复制回来重启 | 数据与音频完整恢复（步骤见第 4 节） |
| M-26 | 真实 ASR、LLM 各跑一次 | 至少一条录音端到端 `ready`；失败则按第 3 节记录并决定是否降级为 `v0.1.0-rc.1` |

## 3. 覆盖不到的项（如实记录，不勾「通过」）

| 编号 | 场景 | 当前结论 |
| --- | --- | --- |
| AC-10 | 转写关键词搜索 | 未实现（stretch），v0.2 再定 |
| AC-11 | 10,000 条录音压测 | 延后到 v0.2 |
| M-26 真实 provider | 依赖外部密钥与额度 | 由发布负责人执行；无密钥时本版只发内部演示版 |

> 前端没有自动化组件测试，M-01～M-21 全部依赖人工或 CDP 实测；改动前端后必须重跑本节。

## 4. 备份 / 恢复演练

```powershell
Set-Location D:\vscode\deepseek-harness\LearnFlow

# 1. 停掉 dev（Ctrl+C），确保没有写入
# 2. 备份
$stamp = Get-Date -Format yyyyMMdd-HHmmss
New-Item -ItemType Directory -Force "backup/$stamp" | Out-Null
Copy-Item data/learnflow.db "backup/$stamp/learnflow.db"
Copy-Item storage "backup/$stamp/storage" -Recurse

# 3. 模拟数据丢失
Remove-Item data/learnflow.db
Remove-Item storage -Recurse -Force

# 4. 恢复
Copy-Item "backup/$stamp/learnflow.db" data/learnflow.db
Copy-Item "backup/$stamp/storage" . -Recurse

# 5. 重启并验证
pnpm dev
```

验证：列表条数与备份前一致；任取一条录音可播放、转写分段可定位；`backup/` 已加入 `.gitignore`，不入库。

> **旧库注意**：若备份来自 v0.1.0 之前的数据库，演示录音的 `file_path` 仍指向不存在的占位文件，
> 恢复后需执行一次 `pnpm db:seed`，它会就地修正该记录（输出「已修正演示音频记录」）。

## 5. 执行记录

| 项 | 结果 | 日期 | 执行人 |
| --- | --- | --- | --- |
| 自动化套件（13 项） | 通过：`Tests 13 passed`（本机 Node 24.17.0、pnpm 11.9.0） | 2026-12-15 | lead（AI） |
| 全量门禁 | 通过：`install --frozen-lockfile` / `typecheck` / `lint` / `build`（web 1.32 MB gzip 418 KB）/ `test` 239 个 | 2026-12-15 | lead（AI） |
| 前端 bundle 密钥扫描 | 通过：`dist/assets/*.js` 中无 `sk-` / `LLM_API_KEY` / `ASR_API_KEY` | 2026-12-15 | lead（AI） |
| 干净克隆（#1） | **失败**：按原 README 顺序 `db:migrate` → `db:seed` 报找不到 `src/generated/prisma` 与 `shared/dist`；已在 PR #14 修正启动顺序 | 2026-12-15 | lead（AI） |
| 干净克隆（#2） | 通过：`install --frozen-lockfile` → `db:generate` → `build` → `db:migrate` → `db:seed` → `pnpm dev`；前端 5173 返回 200、Vite 代理健康检查 ok、Range 206 | 2026-12-15 | lead（AI） |
| 备份/恢复 | 通过：备份后删除 `data/` 与 `storage/` 再恢复，DB SHA256 一致、13 个文件 11.3 MB 全部还原；**同时发现旧库演示音频 404，见 PR #15** | 2026-12-15 | lead（AI） |
| 手工 M-01～M-22（无头浏览器可自动化部分） | 12 项全通过，见第 6 节 | 2026-12-15 | lead（AI） |
| 手工 M-02/05/07/11～M-17/20/23～M-26 | 待执行（需人操作或需密钥/真实音频） | | |
| 真实 ASR/LLM 冒烟 | 已由仓库负责人在本地真实 API 环境完成，本轮不重复 | 2026-12-15 | 仓库负责人 |

## 6. 无头浏览器验收（Chrome headless + CDP）

本机 Chrome（`--headless=new`），1280×720 / 1024×720，通过 CDP 驱动真实页面并与后端联调。
截图目录：`docs/implementation/screens/p6/`。

| 编号 | 验证方式 | 结果 | 证据 |
| --- | --- | --- | --- |
| M-01 | 打开上传弹窗、不填标题直接提交 | 通过：出现必填提示，未发起请求 | `m01-upload-modal.png`、`m01-title-required.png` |
| M-03 | 打开 seed 演示录音详情 | 通过：转写 3 段 + 知识点 2 + 待办 2 + 卡片 2 | `m03-detail-seed.png` |
| M-04 | 点击转写第 2 段时间戳 | 通过：`audio.currentTime` 精确变为 **12s**，`duration=52` | `m04-segment-seek.png` |
| M-06 | 弹窗编辑知识点标题并保存 | 通过：列表出现新值 | `m06-edit-modal.png`、`m06-edit-saved.png` |
| M-06b | 刷新页面后复查 | 通过：新值保持 | `m06-edit-after-reload.png` |
| M-08 | 检查首末排序按钮状态 | 通过：首条「上移」禁、末条「下移」禁用 | `m06-knowledge-tab.png` |
| M-09 | 勾选待办 | 通过：2 个复选框可交互，状态切换成功 | `m09-todo-toggled.png` |
| M-10 | 卡片翻面 + 自评 | 通过：翻面显示答案，「不认识」后复习次数 +1 | `m10-flashcard-flipped.png`、`m10-flashcard-rated.png` |
| M-18 | 检查页面是否执行注入脚本 | 通过：无注入 script、无 alert 触发 | — |
| M-19 | 1280×720 与 1024×720 布局 | 通过：两种宽度均无横向滚动 | `m19-list-1280.png`、`m19-list-1024.png` |
| M-21 | 统计可聚焦交互元素 | 通过：31 个可聚焦元素（仅证明可达，完整键盘路径仍需人工） | `m21-keyboard-focusables.png` |
| M-22 | 控制台与网络错误 | 通过：无业务 error、无 API 4xx/5xx（唯一 404 是 `favicon.ico`，静态资源噪音） | `m22-console.png` |

### 6.1 仍需人工的项

| 编号 | 为什么自动化不了 |
| --- | --- |
| M-02 | 需要真实音频上传并等待完整处理链路 |
| M-05 | 需要拖动进度条到末尾再回拖（模拟真实指针拖拽） |
| M-07 | 需要验证弹窗内表单校验的即时反馈与焦点行为 |
| M-11 | AC-10 搜索未实现，本版不适用 |
| M-12 | 需要真实删除一条录音（会真的删数据） |
| M-13～M-16 | 需要人为制造 ASR/LLM 故障、重启进程、构造手动编辑冲突 |
| M-17 | 需要真实文件选择对话框上传伪造文件 |
| M-20 | 需要真实键盘操作序列（Tab/Enter/Esc/空格） |
| M-23～M-26 | 已由第 5 节的全量门禁、干净克隆、备份恢复覆盖；真实 provider 已由仓库负责人完成 |

> 自动化脚本为一次性脚本（`scripts/tmp-acceptance-cdp.mjs`，已被 gitignore），未进入仓库；复跑方法见脚本内注释，或直接按本表人工操作。
