# P2 实施记录：录音上传、列表、详情、删除与播放

- 文档编号：LF-IMPL-P2-001
- 实施日期：2026-12-07
- 对应计划：`docs/developments.md` 4.3 P2（原排期 D3～D5，12/09～12/11）
- 关联决策：`docs/adr/0001-mvp-decisions.md`
- 状态：后端 PR #5、前端与文档 PR #6 均已合入 `origin/dev`；M1 tag `v0.1.0-m1` 已创建并推送（`fe65b6e`）

## 1. 结论

P2 目标「上传 → 列表 → 详情 → 播放 → 删除」已在本地跑通，后端接口、前端页面、错误路径与测试均完成：

- `POST /api/v1/recordings` 流式接收 multipart，校验扩展名 / MIME / magic bytes，限制 200 MB，成功返回 201；
- 列表支持 `status`、`cursor`、`limit`，按创建时间倒序；
- 详情返回元数据、状态与错误信息；删除返回 204 并级联清理数据库与音频目录；
- 音频流支持单段 Range，`Range: bytes=0-1023` 返回 206 与正确 `Content-Range`，越界返回 416；
- 前端完成上传弹窗（拖拽 / 选择、进度、取消）、列表筛选、详情页与自定义播放器、删除二次确认；
- `pnpm typecheck`、`pnpm lint`、`pnpm build`、`pnpm test` 全部通过；服务端 25 个测试、全仓 30 个测试；
- 本机用真实 multipart 上传与 Chrome 无头浏览器走通上传、列表、详情、播放、删除。

## 2. 交付内容

### 2.1 后端接口

| 方法 | 路径 | 实现 |
| --- | --- | --- |
| POST | `/api/v1/recordings` | `middleware/upload.ts` 流式解析 multipart；`services/recording.service.ts` 建档；201 |
| GET | `/api/v1/recordings` | `lib/pagination.ts` 解析参数，`recording.repository` 游标分页；200 |
| GET | `/api/v1/recordings/:id` | 详情 DTO，不返回服务端 `filePath`；200/404 |
| DELETE | `/api/v1/recordings/:id` | DB 级联删除 + 音频目录删除；204/404 |
| GET | `/api/v1/recordings/:id/audio` | 单段 Range、206/416、路径穿越防护；200/206 |

上传链路：

```text
multipart 流
  → storage/tmp/{uuid}.part（边写边校验大小）
  → 校验扩展名 / MIME / 文件头
  → 原子 rename 到 storage/recordings/{id}/original.{ext}
  → 写入 recordings 表（status=uploaded）
  → 失败时删除临时文件或已移动目录
```

### 2.2 文件与模块

| 文件 | 内容 |
| --- | --- |
| `apps/server/src/lib/multipart.ts` | 单文件流式 multipart 解析；跨 chunk boundary、字段上限、中断清理 |
| `apps/server/src/lib/file-type.ts` | mp3 / m4a / wav / webm 扩展名、MIME、magic bytes 识别；文件名清洗 |
| `apps/server/src/lib/range.ts` | 单段 Range 解析（闭区间、开区间、后缀、越界） |
| `apps/server/src/lib/pagination.ts` | `cursor` / `limit` / `status` 校验 |
| `apps/server/src/middleware/upload.ts` | 上传字段校验与临时目录约定 |
| `apps/server/src/services/recording.service.ts` | 建档、列表、详情、删除、DTO 映射 |
| `apps/server/src/services/storage.service.ts` | 路径穿越防护、文件 stat、目录删除、临时文件清理 |
| `apps/server/src/routes/recordings.routes.ts` | 录音生命周期路由与音频流 |
| `apps/server/src/lib/app-error.ts`、`middleware/error-handler.ts` | 错误响应支持附加 `Content-Range` 等协议头 |
| `apps/web/src/api/recordings.ts` | 列表、详情、删除、上传、音频 URL |
| `apps/web/src/lib/http.ts` | `{ data, meta }` 解析、XHR 上传进度与取消 |
| `apps/web/src/features/upload/**` | 上传弹窗、文件校验、进度、取消 |
| `apps/web/src/features/recordings/**` | 表格、状态标签、删除确认 |
| `apps/web/src/components/{AudioPlayer,EmptyState,ErrorState}.tsx` | 播放器与通用状态组件 |
| `apps/web/src/hooks/{useRecordings,useAudioPlayer}.ts` | TanStack Query 列表/详情/删除、播放器状态 |
| `apps/web/src/pages/{RecordingListPage,RecordingDetailPage}.tsx` | 列表与详情页 |

### 2.3 前端交互

- 上传：AntD `Upload.Dragger` + 标题（默认取文件名）+ 语言；XHR 上传显示百分比，可取消；成功后刷新列表并提示「上传成功」。
- 列表：全部 / 待处理 / 已完成 / 失败筛选；表格显示标题、文件名、大小、时长、状态、创建时间；空/加载/错误三态；游标分页「加载更多」。
- 详情：标题、状态、元数据、播放器、文件信息、处理状态；失败时显示错误信息；删除二次确认后返回列表。
- 播放器：播放/暂停、进度拖动、时间显示、0.75×～2× 倍速；音频元数据加载后回填详情页显示时长（不写库）。
- 错误：沿用 `lib/error-messages.ts` 的统一错误码中文映射，上传失败在弹窗内展示，删除/加载失败用 AntD `message` / 错误态。

## 3. 与计划书的差异

| 项 | 计划书 | 实际 | 原因 |
| --- | --- | --- | --- |
| multipart 解析 | `middleware/upload.ts`，未指定库 | 自研 `lib/multipart.ts`，未新增依赖 | 遵守「最小依赖」；单文件场景可控，并覆盖跨 chunk boundary、超限、中断清理 |
| 上传时长 | 详情展示时长 | 上传阶段 `durationMs=0`（未知）；详情页用浏览器音频元数据回显 | 不引入 ffmpeg / 音频元数据库；P3 ASR 返回分段后再写库 |
| 列表筛选 | 支持状态筛选 | P2 提供全部/待处理/已完成/失败 | P2 只有 `uploaded` 与 seed 的 `ready`；`transcribing`/`structuring` 由 P3 加入 |
| AC-03 测试 | 上传 >200 MB | 集成测试注入 1 MB 上限，验证同一 413 路径；共享常量测试断言 200 MB | 避免 CI 传输 200 MB；生产阈值仍为 `MAX_AUDIO_BYTES` |
| 首页 | P1 健康检查页 | 改为录音列表，移除占位首页与 `api/health` | P2 的 `/` 按需求就是录音列表；健康检查仍保留 `/api/v1/health` |
| M1 tag | 合并后在 `dev` 打 `v0.1.0-m1` | 已在 `dev` 创建并推送 annotated tag `v0.1.0-m1`（指向 `fe65b6e`） | 计划动作已完成 |

## 4. 验证结果

### 4.1 自动门禁

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（shared / server / web） |
| `pnpm lint` | 通过 |
| `pnpm build` | 通过；web bundle 约 1.3 MB（gzip 413 KB），仍有 chunk 体积提示 |
| `pnpm test` | 通过；server 25 个 + shared 5 个，共 30 个 |
| 服务端测试明细 | health 5、migration 1、recordings API 10、range 4、file-type 5 |

### 4.2 接口手工验证

```powershell
# 上传真实 WAV（curl.exe 的 multipart）
curl.exe -sS -X POST `
  -F "title=第 7 讲 条件概率（本机验收）" `
  -F "language=zh-CN" `
  -F "audio=@C:\path\lecture.wav;type=audio/wav" `
  http://127.0.0.1:3000/api/v1/recordings
```

结果：

- 上传返回 201，`status=uploaded`，文件落在 `storage/recordings/{id}/original.wav`；
- `Range: bytes=0-1023` 返回 `206`、`Content-Range: bytes 0-1023/176444`、`Content-Length: 1024`；
- 列表、详情、删除均按预期返回；删除后目录不存在、DB 无记录。

### 4.3 页面验证（本机 Chrome 无头 + CDP）

- 列表页加载 seed 与上传数据，1280×800 无横向滚动；
- 通过浏览器真实上传 2 秒 WAV：弹窗选文件后标题自动填入，点击「开始上传」显示进度，成功后列表新增记录并提示「上传成功」；
- 详情页音频加载成功，显示 `00:02` 时长，可播放/拖动进度；
- 点击列表「删除」→ 确认弹窗 → 确认后记录消失并提示「录音已删除」。

截图：

![P2 列表页](screens/p2-list.png)

![P2 上传成功](screens/p2-upload.png)

![P2 详情与播放器](screens/p2-detail.png)

## 5. 已知限制与风险

1. **上传阶段时长未知**：列表显示「未知」，详情页在音频元数据加载后回显实际时长；P3 转写完成后应回填 `duration_ms`。
2. **自研 multipart 解析器**：只支持单文件 + 文本字段，边界与错误路径已有测试；如果后续出现多文件、复杂表单或大文件并发，评估改用 `busboy`。
3. **seed 演示音频缺失**：`demo/seed-not-audio.mp3` 不存在，打开 seed 详情播放器会提示音频不可用；P6 补充验收素材。
4. **Windows 开发时 Vite watcher 偶发 EBUSY**：编辑器原子写临时文件时 Vite 监听到已删除目录会退出；重启 `pnpm dev` 即可，不影响构建产物。
5. **前端 bundle 偏大**：AntD 全量引入约 1.3 MB；P6 可按页面动态 import 拆包。
6. **未做真实 200 MB 上传**：生产上限由共享常量与流式写入保证，CI 用注入的小上限验证同一条 413 路径；发布前可在本机用大文件补一次冒烟。

## 6. 下一步（P3）

- ASR provider（Mock + OpenAI 兼容真实适配器）与上传后异步任务投递；
- 状态机 `uploaded → transcribing → transcribed → structuring → ready/failed`；
- 自动重试、幂等、转写与分段事务入库；
- `GET /recordings/:id/transcript`、`POST /recordings/:id/retry` 与前端转写 Tab / 分段定位播放；
- 用 Mock ASR 夹具覆盖 AC-04、AC-06、AC-08。