# P5 实施记录：编辑、异常与硬化

- 文档编号：LF-IMPL-P5-001
- 实施日期：2026-12-13
- 对应计划：`docs/developments.md` 4.6 P5（原排期 D12～D14，12/22～12/24）
- 状态：P5 六个小任务全部完成并验证。对照计划书退出标准：AC-01～AC-09、AC-12 均在服务端集成测试与本机页面实测通过；两个分支待 PR 合入 `dev`

## 1. 任务拆分与小任务映射

P5 在计划书中有 8 项任务。为便于逐段交付与复核，拆成 6 个可独立验证的小任务，每批执行 2 个：

| 小任务 | 对应计划任务 | 分支 | 状态 |
| --- | --- | --- | --- |
| 1 | 知识点编辑（服务端 PATCH + 校验 + 测试） | `feature/content-editing` | 已完成 |
| 2 | 知识点编辑（前端编辑弹窗 + 列表入口 + 页面实测） | `feature/content-editing` | 已完成 |
| 3 | 失败重试 UI + 错误码中文提示 | `feature/error-retry-hardening` | 已完成 |
| 4 | 进程重启恢复 + 日志字段补齐 + 健康检查 | `feature/error-retry-hardening` | 已完成 |
| 5 | 安全硬化（路径穿越、XSS、密钥扫描、错误响应脱敏） | `feature/error-retry-hardening` | 已完成 |
| 6 | 兼容性与键盘可达性核查 + AC-02～AC-09/AC-12 回归 | `feature/error-retry-hardening` | 已完成 |
| stretch | 转写搜索、待办/卡片增删改、上传取消、409 并发 | 视主链路情况 | 待定 |

## 2. 本批结论（小任务 1～2）

计划书中 `feature/content-editing` 的退出标准「AC-09；校验」中属于知识点编辑的部分已完成：

- 新增 `PATCH /api/v1/knowledge-points/:id`，只允许修改 `title` 与 `content`；
- 校验规则与服务端共享常量 `TEXT_LIMITS` 对齐：标题非空、≤200 字，内容非空、≤5000 字；空值、纯空白、显式 `null`、未知字段、空请求体统一 400；知识点不存在 404；
- 标题保存时裁剪首尾空白，内容保持原样（保留缩进与换行）；
- 编辑成功后列表局部替换 + 失效缓存，刷新页面仍保持新值；
- 前端新增编辑弹窗，只提交改动过的字段，未改动直接关闭且不发请求；校验与服务端一致，中文错误提示；
- `pnpm typecheck`、`pnpm lint`、`pnpm test` 全绿；本机 HTTP + Edge 无头 CDP 实测通过。

## 2.1 本批结论（小任务 3～4）

计划书中 `feature/error-retry-hardening` 的重试与恢复部分已完成：

- 失败横幅按 `failed_stage` 区分「转写失败 / 内容整理失败」，按钮文案随之切换为「重试转写 / 重试整理」，阶段缺失时按钮禁用；
- 横幅同时展示服务端中文错误、按错误码给出的处理建议、`errorCode` 标签与已自动重试次数；
- 重试请求显式携带 `stage`，服务端按阶段校验（不匹配 409），前端只在转写失败时重跑 ASR、整理失败时只重跑结构化；
- 详情页失败时自动切到相关 Tab（转写失败→转写，整理失败→知识点），处理状态面板的「失败阶段 / 错误说明」改为中文；
- 进程重启恢复：`recoverInterruptedRecordings` 改为「读取 + 条件更新」，避免覆盖并发推进的状态，并可选重新排队（默认不排队）；
- 日志：新增白名单过滤与敏感信息脱敏（Bearer、API Key、`sk-` 前缀、URL 参数、本地绝对路径），失败日志补齐 `stage`；
- 健康检查新增数据库探测（`db=ok|error`）与 `uptimeSeconds`，探测失败返回 503 且不暴露连接信息；
- `pnpm typecheck`、`pnpm lint`、`pnpm test` 全绿（server 209 个）；本机重启恢复、失败 UI 与兼容性/键盘可达性 CDP 实测通过。

## 2.2 本批结论（小任务 1～2）

## 3. 交付内容

### 3.1 服务端

| 文件 | 改动 |
| --- | --- |
| `apps/server/src/routes/knowledge-points.routes.ts` | 新增。`PATCH /:id`，只做参数解析与响应 |
| `apps/server/src/routes/index.ts` | 注册 `/knowledge-points` 路由 |
| `apps/server/src/services/learning-content.service.ts` | 新增 `parseUpdateKnowledgePointRequest`、`updateKnowledgePoint` |
| `apps/server/src/repositories/knowledge-point.repository.ts` | 新增 `findById`（`findUnique`） |
| `apps/server/src/__tests__/learning-content.api.test.ts` | 新增 4 个用例：保存与列表一致、单字段更新、非法输入矩阵、边界长度与 404 |

校验实现要点：

| 输入 | 结果 |
| --- | --- |
| `{}` | 400 `VALIDATION_ERROR`「请至少提交标题或内容」 |
| `{ title: '' / '   ' / null }` | 400「标题不能为空」/「标题必须是字符串」，`details[0].field=title` |
| `{ title: 'x'.repeat(201) }` | 400「标题不能超过 200 个字符」 |
| `{ content: 'x'.repeat(5001) }` | 400「内容不能超过 5000 个字符」 |
| `{ sortOrder: 3 }` | 400「不支持的字段：sortOrder」 |
| `{ title: '  新标题  ' }` | 200，落库为 `新标题`，`content` 保持原值 |
| 不存在的 id | 404 `NOT_FOUND` |

### 3.2 前端

| 文件 | 改动 |
| --- | --- |
| `apps/web/src/api/knowledge-points.ts` | 新增 `updateKnowledgePoint(id, payload)` |
| `apps/web/src/hooks/useLearningContent.ts` | 新增 `useUpdateKnowledgePoint`：成功后替换单条 DTO，`onSettled` 失效列表 |
| `apps/web/src/features/knowledge/KnowledgeEditModal.tsx` | 新增。表单弹窗、脏字段提交、校验、成功/失败提示 |
| `apps/web/src/features/knowledge/KnowledgeList.tsx` | 每条知识点右侧「编辑」按钮（带 `aria-label`），持有弹窗状态 |

### 3.3 依赖审计（2026-12-13 补做）

本机 `.npmrc` 使用 `registry.npmmirror.com`，该源没有实现 audit 接口，因此首次执行报 `ERR_PNPM_AUDIT_ENDPOINT_NOT_EXISTS`。本次用 `--registry` **临时指定官方源** 执行，未改动全局或用户级配置：

```powershell
pnpm audit --prod --registry=https://registry.npmjs.org/
```

首次结果（2 个 high，均为 Prisma 7 的传递依赖）：

| 包 | 版本 | 漏洞 | 传递链 |
| --- | --- | --- | --- |
| `ini` | 1.3.0 | 原型污染 GHSA-qqgx-2p2h-9c37（`<1.3.6`） | `@prisma/adapter-better-sqlite3` / `prisma` → `better-sqlite3` → `prebuild-install` → `rc` → `ini` |
| `effect` | 3.20.0 | `Schema.TemplateLiteral` 正则 ReDoS GHSA-7589-6fvf-x4pw（`<=3.22.0`） | `prisma` → `@prisma/config` → `effect`（上游锁定精确版本 3.20.0） |

处理方式：在根 `pnpm-workspace.yaml` 增加 overrides（未直接升级 Prisma，避免超出本阶段范围）：

```yaml
overrides:
  ini@<1.3.6: ^1.3.6
  effect@<=3.22.0: ^3.22.1
```

修复后实际安装 `ini@1.3.8`、`effect@3.22.6`，重新审计结果 **`No known vulnerabilities found`**。

回归验证（确认传递依赖升级没有破坏链路）：

| 命令/场景 | 结果 |
| --- | --- |
| `pnpm install --registry=https://registry.npmjs.org/` | 成功；仅 `ini`、`effect` 被替换，pnpm 顺带去重了若干旧版本 |
| `pnpm typecheck` / `pnpm lint` | 通过 |
| `pnpm test` | 通过；server 209 个、shared 6 个 |
| `pnpm build` | 通过（web bundle 1.32 MB / gzip 417 KB） |
| 运行时：Prisma CLI generate + 建表 | 正常，`prisma generate` 成功 |
| 运行时：better-sqlite3 读写 | `/health` 返回 `db=ok`；列表查询正常 |
| 完整链路 | 上传 WAV → `ready` → 3 条知识点 → 删除 204 |

> 备注：`pnpm install` 会按 overrides 重新解析锁文件，`pnpm-lock.yaml` 有变更，需与 `pnpm-workspace.yaml` 一起提交。

## 4. 与计划书的差异

| 项 | 计划书 | 实际 | 原因 |
| --- | --- | --- | --- |
| 编辑范围 | 「知识点编辑：标题/内容校验」 | 仅 `title` / `content`，不支持调整排序 | 排序调整不在 P5 最小集内，避免扩大接口面 |
| 空值处理 | 「空值/超长拒绝」 | 拒绝空字符串/纯空白/`null`，不做删除 | 保持 PATCH 只改内容，删除留给后续需求 |
| 编辑入口 | 未指定 | 每条知识点行内「编辑」文本按钮 | 项目未安装 `@ant-design/icons`，按「最小依赖」原则未新增，用文字按钮 |
| 分支 | `feature/content-editing` | 已从当前工作分支 `feature/learning-content-ui` 切出（堆叠分支） | P4 两个分支尚未合入 `dev`，需按顺序合并 |

### 4.1 小任务 3～4 的交付与差异

| 文件 | 改动 |
| --- | --- |
| `apps/web/src/components/FailedBanner.tsx` | 新增。失败横幅：阶段标题、中文错误、处理建议、错误码、重试次数、重试按钮 |
| `apps/web/src/components/RetryButton.tsx` | 新增。按阶段生成「重试转写 / 重试整理」，阶段缺失禁用 |
| `apps/web/src/components/ProcessingStatus.tsx` | 失败分支改为复用失败横幅，去掉旧的裸按钮 |
| `apps/web/src/lib/error-messages.ts` | 追加 `FAILURE_HINTS`、阶段中文名/按钮文案、`normalizeFailedStage` |
| `apps/web/src/api/recordings.ts`、`hooks/useRecordings.ts` | 重试请求可携带 `stage` |
| `apps/web/src/pages/RecordingDetailPage.tsx` | 按阶段重试、失败时自动切 Tab、状态面板中文错误说明 |
| `packages/shared/src/types/{api,recording}.ts` | `HealthDto` 增加 `uptimeSeconds` / `db`；新增 `RetryRecordingRequest` |
| `apps/server/src/services/recovery.service.ts` | 恢复改为条件更新 + 可选重新排队，返回 `queued` |
| `apps/server/src/lib/logger.ts` | 白名单过滤 + 敏感信息脱敏 + 导出 `sanitizeLogContext`、`redactText` |
| `apps/server/src/routes/health.routes.ts` | 数据库探测（2s 超时），失败返回 503 |
| `apps/server/src/index.ts` | 启动恢复后记录 `recovery_completed` |
| `apps/server/src/services/{transcription,extraction}.service.ts` | 失败日志补齐 `stage` |
| `apps/server/src/lib/__tests__/logger.test.ts` | 新增。脱敏 3 例 + 白名单/写盘 3 例 |
| `apps/server/src/{__tests__/health,services/__tests__/recovery.service}.test.ts` | 新增健康探测 2 例、恢复 2 例，更新既有断言 |

| 项 | 计划书 | 实际 | 原因 |
| --- | --- | --- | --- |
| 自动重跑中断任务 | 未要求 | 恢复默认只标失败，不自动排队；预留 `enqueue` 选项 | 避免重启瞬间批量调用外部服务，保留用户可控 |
| 健康检查 | 「health.routes 追加」 | 增加数据库探测与运行时长，失败 503 | 便于判断重启是否完成、数据库是否可用 |
| 日志实现 | 记录指定字段 | 追加白名单 + 脱敏 | 用白名单兜住「以后有人多传正文/路径」的情况 |

## 5. 验证结果

### 5.1 自动门禁

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（shared / server / web） |
| `pnpm lint` | 通过 |
| `pnpm test` | 通过；server 209 个（知识点编辑 4 + 日志 9 + 恢复 2 + 健康 2 + 安全 9 + P5 验收 12，其余为既有）、shared 6 个 |

### 5.2 本机 HTTP 实测（Mock ASR/LLM）

```text
upload  = 201（status=uploaded）
status  = ready
count   = 3 knowledge points
PATCH   { title: "  编辑后的标题  ", content: "编辑后的内容\n第二行" } → 200
patched title  = [编辑后的标题]         # 首尾空白已裁剪
reloaded title = [编辑后的标题]         # 重新请求列表保持新值
PATCH   { title: "   " } → 400 {"code":"VALIDATION_ERROR","message":"标题不能为空"}
```

### 5.3 页面实测（Edge 无头 + CDP，1280×720 视口）

| 检查 | 结果 |
| --- | --- |
| 点击「编辑」打开弹窗 | `modal-open` |
| 标题清空后保存 | 字段下方提示「请输入标题」，请求未发出 |
| 填写合法值保存 | 弹窗关闭，列表即时显示「CDP 编辑标题」与内容 |
| 刷新页面并切到知识点 Tab | 新值仍在（`afterReloadKeepsEdit=True`） |
| 编辑按钮可聚焦、有可访问名 | `ariaLabel=编辑知识点：…`，`focusable=true`，高度 24px |
| 浏览器控制台错误 | 0 个 |

截图：![P5 知识点编辑](screens/p5-knowledge-edit.png)

### 5.4 重启恢复实测（本机，真实进程）

```text
# 重启前：手工插入一条 status=structuring 的遗留录音
{"id":"p5-demo-interrupting","status":"structuring","retryCount":1}

# 停服务 → 重新启动，启动日志：
{"level":"warn","message":"recovery_interrupted_recordings","transcribing":0,"structuring":1,"queued":0,"total":1}
{"level":"info","message":"recovery_completed","transcribing":0,"structuring":1,"total":1}

# 重启后：
{"id":"p5-demo-interrupting","status":"failed","failedStage":"structuring","errorCode":"INTERRUPTED","errorMessage":"服务重启导致任务中断，请重试","retryCount":1}

# 健康检查（数据库探测）：
{"data":{"status":"ok","uptimeSeconds":41,"db":"ok"}}
```

错误码→阶段不匹配时服务端拒绝：

```text
POST /recordings/p5-demo-llm-failed/retry  {"stage":"transcribing"}
→ 409 {"error":{"code":"CONFLICT","message":"当前失败阶段为 structuring，不能按 transcribing 重试"}}
```

### 5.5 失败 UI 实测（Edge 无头 + CDP，1280×720 视口）

| 场景 | 结果 |
| --- | --- |
| 转写失败（`ASR_FAILED`） | 标题「转写失败」、按钮「重试转写」、含处理建议与 `ASR_FAILED` 标签、含「已自动重试 3 次」、默认停在转写 Tab |
| 整理失败（`LLM_FAILED`） | 标题「内容整理失败」、按钮「重试整理」、默认自动切到知识点 Tab、含整理相关建议 |
| 重启中断（`INTERRUPTED`） | 横幅文案「内容整理失败 · 服务重启导致任务中断，请重试 · 服务重启时任务尚未完成…· INTERRUPTED · 已自动重试 3 次」 |
| 处理状态面板 | 「失败阶段」「错误说明」均为中文，页面不再出现 `structuring` 等原始枚举 |
| 点击「重试整理」 | 发出 POST，提示「已重新提交整理任务」，横幅随状态变化消失 |
| 浏览器控制台错误 | 0 个 |

截图：

![P5 转写失败横幅](screens/p5-failed-asr.png)

![P5 整理失败横幅](screens/p5-failed-structuring.png)

## 2.3 本批结论（小任务 5～6）

**安全硬化（AC-12）**

| 检查项 | 结论 |
| --- | --- |
| 路径穿越 | `resolveStoragePath` 已把 `filePath` 限制在 `UPLOAD_DIR` 内；新增 3 种穿越载荷（相对 / 绝对 / 反斜杠）与 id 内穿越片段的回归测试，均返回 404 且不泄漏路径 |
| XSS | 前端无 `dangerouslySetInnerHTML` / `innerHTML` / `eval`；服务端对文本不做 HTML 转义（React 默认转义），但所有接口返回 `application/json` + `nosniff`，脚本载荷无法被当作 HTML 执行 |
| 密钥扫描 | `git ls-files` 确认 `.env`、`storage/`、`data/` 均未入库；全仓扫描只命中测试用的假密钥；`.env.example` 不含真实值 |
| 错误响应脱敏 | 全局错误中间件只返回统一错误码与中文消息；新增测试确认响应不含异常栈、`D:\` 路径、`node_modules` 片段 |
| 安全响应头 | 新增 `security-headers.ts`：`nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: same-site`（未引入 helmet 依赖） |
| 依赖审计 | 已执行（见 3.3），修复后 `No known vulnerabilities found` |

**兼容性与键盘可达性**

| 检查项 | 结果 |
| --- | --- |
| 1280×720 列表页 | `scrollWidth 1265 < 1280`，无横向滚动 |
| 1280×720 详情页 | `scrollWidth 1265 < 1280`，无横向滚动，四个 Tab 齐全 |
| 1024×720 详情页 | `scrollWidth 1009 < 1024`，无横向滚动（额外回归） |
| 上传 / 播放 / 勾选 / 翻面 / 编辑 | 均为原生 `button` / `input[type=checkbox]`，可 Tab 聚焦；播放器带 `aria-label` |
| 知识点编辑 | Tab 可聚焦「编辑」按钮（`aria-label=编辑知识点：…`），Enter 打开弹窗后焦点进入弹窗 |
| 弹窗关闭 | Esc 可关闭 |
| 待办勾选 | Checkbox 可聚焦，点击切换状态成功 |
| 卡片翻面 | 「翻开卡片」按钮可聚焦（3 张卡片均可） |

> 浏览器版本说明：本机以 Edge（Chromium 内核）无头模式实测。Chrome 与 Edge 同内核，未在本机单独跑 Chrome，属于**未独立验证**项。

**AC 回归**

新增 `acceptance.p5.test.ts` 12 个用例覆盖 AC-02、AC-03、AC-04、AC-05、AC-06、AC-07、AC-08、AC-09、AC-12；AC-01 沿用 `acceptance.p4.test.ts`。

## 6. 提交记录

| 顺序 | 分支 | 内容 | 状态 |
| --- | --- | --- | --- |
| 1 | `feature/content-editing` | 知识点 PATCH、编辑弹窗、测试、本文档与截图 | 已提交 `6fd2c0f` |
| 2 | `feature/error-retry-hardening` | 失败重试 UI、恢复、日志、健康检查、测试 | 已提交 `e70d9c1` |
| 3 | `feature/error-retry-hardening` | 安全硬化、日志规则修正、兼容性与 AC 回归 | 本轮提交 |

> 一次性冒烟脚本（HTTP PATCH、失败数据构造、CDP 驱动、日志校验）用后已删除，未沉淀到 `scripts/`；演示数据已清理。

## 7. 已知限制与风险

### 7.1 本轮已解决

| 原风险 | 处理方式 |
| --- | --- |
| 日志白名单需人工维护，漏登记会静默丢字段 | 改为「敏感字段黑名单 + 长文本脱敏」：新增元数据默认放行，`filePath`/`transcriptText`/`cardFront` 等仍被拦截；实测发现 `path`、`fileSizeBytes` 被误拦后已修正并加回归测试 |
| 错误消息可能夹带密钥/路径 | `toLogError` 统一脱敏；对外错误响应不含异常详情 |
| 缺少安全响应头 | 新增 `security-headers.ts`，成功与失败响应均覆盖 |
| 兼容性/键盘可达性未验证 | 本机 1280×720、1024×720 实测无横向滚动；编辑/勾选/翻面/弹窗 Esc 均可用键盘完成 |
| 依赖漏洞未审计 | 换官方源执行 `pnpm audit --prod`，发现 2 个 high（ini 原型污染、effect ReDoS），已用 overrides 修复并完成回归（见 3.3） |

### 7.2 本轮补充解决（P5 收尾）

针对上一轮遗留的四项风险，逐项处理如下：

| 原风险 | 处理方式 | 验证 |
| --- | --- | --- |
| 知识点排序不可编辑 | 新增 `PATCH /knowledge-points/:id/reorder`（`direction: up\|down`），知识点列表每条加「上移/下移」按钮，首尾项自动禁用 | 界面点击第二条「上移」后顺序变化，刷新后保持；服务端 4 个用例覆盖移动、边界幂等、非法方向、404 |
| 无并发冲突检测 | 编辑接口支持可选 `expectedUpdatedAt` 乐观锁，与服务端 `updatedAt` 比较，落后则 409；前端提交时自动带上打开弹窗时的版本，收到 409 提示「已被其他页面修改」 | 服务端 2 个用例；前端 409 分支提示 |
| 编辑会被重新整理覆盖 | 知识点新增 `manuallyEditedAt`（迁移 `20261213063620`）；列表显示「已手动编辑」标记与计数；结构化重试时若存在手动编辑记录则 409，需 `force: true`；前端弹「重新整理会覆盖手动修改 / 仍然覆盖」确认框 | 服务端 3 个用例；界面实测确认框出现并可继续重试 |
| Chrome 未单独验证 | 本机 Chrome 158（Chromium）无头实测 | 列表页/详情页 1280×720 无横向滚动；编辑弹窗校验与保存、待办勾选、卡片翻面三档自评均正常，控制台 0 错误 |

新增文件与改动：

| 文件 | 改动 |
| --- | --- |
| `apps/server/prisma/schema.prisma`、`prisma/migrations/20261213063620_*` | 知识点增加 `manually_edited_at` 列 |
| `apps/server/src/repositories/knowledge-point.repository.ts` | `reorder`、`countManuallyEdited` |
| `apps/server/src/services/learning-content.service.ts` | `moveKnowledgePoint`、`parseMoveKnowledgePointRequest`、乐观锁、编辑写 `manuallyEditedAt` |
| `apps/server/src/services/recording.service.ts` | `parseForceOverwrite`、重试前覆盖检测 |
| `apps/server/src/routes/knowledge-points.routes.ts` | reorder 路由、读取 `expectedUpdatedAt` |
| `packages/shared/src/types/{learning,recording}.ts` | `manuallyEditedAt`、`ReorderKnowledgePointRequest`、`expectedUpdatedAt`、`force` |
| `apps/web/src/features/knowledge/{KnowledgeList,KnowledgeEditModal}.tsx` | 上下移按钮、手动编辑标记、409 提示 |
| `apps/web/src/pages/RecordingDetailPage.tsx` | 覆盖确认弹窗 |

### 7.3 仍然存在（需要后续或你决策）

1. **前端无自动化测试**：编辑弹窗、失败横幅、排序、覆盖确认、键盘可达性均以 CDP 实测为准，未引入组件测试框架。
2. **堆叠分支**：`learning-content-ui` → `content-editing` → `error-retry-hardening`，合并顺序不能颠倒。
3. **恢复仅支持单实例**：按启动时一次性扫描判定中断，多实例需改心跳/超时。
4. **恢复不自动重跑**：有意设计，需要时传 `enqueue`。
5. **审计需要换源**：默认 npmmirror 源无 audit 接口，今后审计要带 `--registry=https://registry.npmjs.org/`；overrides 是临时兜底，Prisma 上游发布含修复版本后应移除。
6. **覆盖保护按「录音级」判断**：只要该录音有任意一条手动编辑，结构化重试就需要确认；无法只保留部分手改内容（重新整理本身是整体替换）。
7. **排序不是拖拽**：提供上移/下移按钮，不支持拖拽排序；知识点较多时点击次数较多。
8. **乐观锁依赖客户端时间戳**：`expectedUpdatedAt` 由前端原样回传服务端 `updatedAt`，不做时钟校准；若客户端篡改该值可绕过冲突检测（单用户 MVP 可接受）。

## 8. P5 后续

- 两个分支按 `content-editing` → `error-retry-hardening` 顺序 PR 合入 `dev`，再在 `dev` 打 `v0.1.0-m2`；
- 进入 P6：验收套件、演示数据（seed）、发布分支与 `v0.1.0` 发布；
- stretch 项（转写搜索、待办/卡片增删改、上传取消、409 并发）视主链路情况再定。