# P3 实施记录：转写链路与阅读

- 文档编号：LF-IMPL-P3-001
- 实施日期：2026-12-07
- 对应计划：`docs/developments.md` 4.4 P3（原排期 D6～D9，12/14～12/17）
- 关联决策：`docs/adr/0001-mvp-decisions.md`（Q2 OpenAI 兼容 ASR、Q4 单机单用户）
- 状态：P3 已通过 PR #8、#9、#10 按顺序合入 `dev`（2026-12-07）；真实 ASR 冒烟待供应商密钥

## 1. 结论

P3 目标「上传后异步转写、状态可见、失败可重试、转写分段可阅读并定位播放」已在本地跑通：

- Mock ASR 下，上传返回 201 后异步转写，状态推进到 `transcribed`，转写与分段事务入库；
- 状态机拒绝非法迁移；同一录音只允许一个任务；自动重试 3 次（2s/8s/20s）后可手动重试；
- 进程重启时，处于 `transcribing` / `structuring` 的录音标记为 `failed`（`INTERRUPTED`）并可重试；
- `GET /api/v1/recordings/:id/transcript` 与 `POST /api/v1/recordings/:id/retry` 可用；
- 详情页转写 Tab 展示分段，点击时间戳定位播放；处理中轮询（2s 起、退避至 30s、页面隐藏暂停）；失败横幅带重试按钮；
- `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build` 全部通过；服务端 79 个测试、共享契约 5 个测试；
- 本机用 30 秒 WAV 走通上传 → 转写 → 阅读，并用 CDP 实际点击分段验证播放器跳转。

## 2. 交付内容

### 2.1 转写链路

```text
POST /recordings（201，status=uploaded）
  → enqueue(recordingId)（进程内串行队列，同 ID 去重）
  → 条件更新 uploaded → transcribing（CAS，抢不到则跳过）
  → ASR provider.transcribe(filePath, language, mimeType)
  → 分段强校验（非空、start < end、时间单调、文本非空/不超长）
  → 事务：删除旧转写 → 写 transcript + segments → transcribing → transcribed
  → 失败：可重试错误按 2s/8s/20s 自动重试，retry_count 落库
  → 超过上限或不可重试：failed + failed_stage=transcribing + error_code
  → POST /retry：failed → transcribing（重试计数归零）→ 重新入队
```

### 2.2 接口

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/v1/recordings/:id/transcript` | 返回转写 DTO 与按 `seqNo` 排序的分段；录音或转写不存在返回 404 |
| POST | `/api/v1/recordings/:id/retry` | 仅 `failed` 且 `failed_stage=transcribing` 可重试；202 返回 `transcribing`；并发重试仅一个成功，其余 409 |

### 2.3 文件与模块

| 文件 | 内容 |
| --- | --- |
| `apps/server/src/providers/asr/{types,mock.provider,real.provider,index}.ts` | ASR 契约、固定夹具、OpenAI 兼容适配器（multipart / verbose_json / 超时与错误分类）、工厂 |
| `apps/server/src/services/recording-state.ts` | 录音状态机与非法迁移拒绝 |
| `apps/server/src/services/task-queue.service.ts` | 进程内串行队列、同一任务去重、等待空闲 |
| `apps/server/src/services/transcription.service.ts` | 任务执行、自动重试、事务写入、失败落库 |
| `apps/server/src/services/transcript.service.ts` | 转写读取与 DTO 映射 |
| `apps/server/src/services/recovery.service.ts` | 启动时中断任务恢复 |
| `apps/server/src/repositories/recording.repository.ts` | 条件状态迁移 `transitionStatus` |
| `apps/server/src/routes/recordings.routes.ts` | 转写读取、手动重试、上传后入队 |
| `packages/shared/src/errors.ts` | 新增 `INTERRUPTED` 错误码 |
| `apps/web/src/api/{transcripts,recordings}.ts` | 转写读取、手动重试 |
| `apps/web/src/features/transcript/**` | 转写面板、分段列表、点击定位 |
| `apps/web/src/components/ProcessingStatus.tsx` | 处理中/失败横幅与重试按钮 |
| `apps/web/src/hooks/{usePolling,useTranscript,useRecordings}.ts` | 轮询退避、转写查询、重试 mutation |
| `apps/web/src/pages/RecordingDetailPage.tsx` | Tab 集成、播放器状态上提、轮询与重试 |

### 2.4 状态机与重试

| 项 | 实现 |
| --- | --- |
| 合法迁移 | `uploaded → transcribing → transcribed → structuring → ready`；处理阶段可 `failed`；`failed → transcribing/structuring` |
| 非法迁移 | 抛 `CONFLICT`（409 语义），任务执行前用 `canTransition` 拒绝 |
| 并发控制 | 条件 UPDATE 抢占；队列按 recordingId 去重；并发手动重试仅一个 202 |
| 自动重试 | 最多 3 次，退避 2s / 8s / 20s；仅超时、限流、网络与 5xx 等 `retryable` 错误 |
| 重试计数 | 每次安排重试先落库；成功后保留已用次数；手动重试归零 |
| 不可重试 | 4xx、非法响应、分段校验失败、文件不可读等直接 failed |
| 重启恢复 | 启动时把 `transcribing` / `structuring` 标记为 failed，`error_code=INTERRUPTED`，保留 `retryCount` |

## 3. 与计划书的差异

| 项 | 计划书 | 实际 | 原因 |
| --- | --- | --- | --- |
| 转写入库时点 | P3-2 队列/状态机，P3-3 再入库 | P3-2 即写入基础转写；P3-3 补强校验、事务、重试与接口 | 避免 P3-2 检查点出现“状态已 transcribed 但无转写数据” |
| 恢复范围 | “超时任务”标记失败 | 启动时把全部处理中录音标记失败 | 单实例 + 内存队列，重启后处理中任务必然已中断；多实例需改心跳 |
| 手动重试阶段 | 按 `failed_stage` 选择转写/结构化 | 当前仅支持 `transcribing`；`structuring` 返回 409 | 结构化任务属于 P4，P4 再接重试目标 |
| `INTERRUPTED` 错误码 | P5 使用 | P3 恢复即引入共享错误码与前端文案 | 提前统一，避免私有字符串 |
| 真实 ASR 冒烟 | D9 前若密钥可用则执行 | 未执行，仅 Mock + 真实适配器单测 | 当前无真实供应商密钥，按计划留到发布前冒烟 |
| 时长回填 | P2 记录期望 P3 回填 `duration_ms` | 未回填；详情页仍用浏览器音频元数据 | P3 计划未列该任务，避免扩大范围；P4/P6 可补 |
| 分支合并 | 三个分支分别 PR → `dev` | 通过堆叠 PR `#8 → #9 → #10` 按顺序 Squash 合入 `dev` | PR 合并顺序与 rebase 方式见第 5 节 |
| 前端测试 | AC-08 页面实测 | 无前端自动化测试，使用本机浏览器 + CDP 实测 | 前端暂无测试基础设施，不引入新依赖 |

## 4. 验证结果

### 4.1 自动门禁

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（shared / server / web） |
| `pnpm lint` | 通过 |
| `pnpm build` | 通过；web bundle 约 1.31 MB（gzip 414 KB），仍有 chunk 体积提示 |
| `pnpm test` | 通过；server 79 个 + shared 5 个，共 84 个 |
| 服务端测试明细 | ASR 19、状态机 6、队列 3、分段校验 6、恢复 3、转写 API 14、转写读取 3、录音 API 10、health 5、migration 1、range 4、file-type 5 |

### 4.2 接口手工验证

```powershell
# 本机生成 30 秒静音 WAV 后上传
curl.exe -sS -X POST `
  -F "title=P3-5 转写阅读实测" `
  -F "language=zh-CN" `
  -F "audio=@apps\server\.tmp-tests\manual-artifacts\manual-upload.wav;type=audio/wav" `
  http://127.0.0.1:3000/api/v1/recordings
```

结果：

- 上传返回 201，`status=uploaded`；
- 约 1 秒后详情为 `transcribed`，`retryCount=0`；
- `GET /transcript` 返回 4 段 Mock 夹具，`seqNo` 0～3，时间戳递增；
- 手工把录音置为 failed 后，`POST /retry` 返回 202，随后恢复为 `transcribed`，`retryCount=0`、`errorCode=null`。

### 4.3 页面验证（本机 Edge 无头 + CDP）

- 详情页显示转写 Tab、4 个分段与「点击时间戳定位播放」提示；
- 点击 `00:19` 分段后，`audio.currentTime` 立即为 `19.2`，该段标记为「当前段落」；
- 失败态显示「转写失败」横幅、错误信息与「重试转写」按钮；
- 点击重试后，接口 202，页面轮询更新为「已转写」，横幅消失、旧转写被覆盖；
- 截图：

![P3 转写阅读](screens/p3-transcript.png)

![P3 失败与重试](screens/p3-failed.png)

## 5. 分支与合并记录

| 顺序 | 分支 | 提交 | 合并方式 |
| --- | --- | --- | --- |
| 1 | `feature/asr-provider` | `1205f58` | PR → `dev`，Squash |
| 2 | `feature/transcription-pipeline` | `74b1b14`、`487bfd3`、`566a22d` | 先 rebase 到合并后的 `dev`，PR → `dev`，Squash |
| 3 | `feature/transcript-ui` | `ba6cefd` | 再 rebase 到合并后的 `dev`，PR → `dev`，Squash |
| 4 | 本记录 | P3-6 文档提交 | 可随 `transcript-ui` 或单独 `chore/docs-p3` 合并 |

> 三个分支是堆叠关系，已按 PR #8 → #9 → #10 顺序合入 `dev`。每个前置 PR 合并后，对下一个分支 rebase 到最新 `dev` 并改 PR base，避免重复包含前序提交；最终均以 Squash 进入 `dev`。

## 6. 已知限制与风险

1. **真实 ASR 未冒烟**：真实供应商尚未选定；适配器要求 OpenAI 兼容 `verbose_json` 且返回 `segments`，不支持时会在冒烟阶段暴露，需要适配器补充分段兜底。
2. **重启恢复假设单实例**：启动时会把所有处理中录音标记失败；若未来多实例部署，必须改为心跳/超时判定。
3. **优雅关停不等待队列**：当前 SIGINT/SIGTERM 只关闭 HTTP 与数据库，运行中的转写依赖下次启动恢复兜底。
4. **结构化重试未开放**：`failed_stage=structuring` 会被恢复标记失败，但 `POST /retry` 暂返回 409，等 P4 实现结构化任务后放行。
5. **`duration_ms` 仍为 0**：详情页时长来自浏览器音频元数据；P4/P6 可在转写成功时用最后一段 `endMs` 回填。
6. **前端无自动化测试**：轮询退避、页面隐藏暂停、点击定位以代码审查 + 本机 CDP 实测为准。
7. **Windows Vite watcher 偶发 EBUSY**：编辑源码的原子临时文件被 Vite 监听时可能退出；重启 `pnpm dev` 即可，不影响构建与生产。
8. **Mock 与真实延迟差异**：Mock 立即返回，真实供应商可能耗时数分钟；UI 轮询与状态机已按长任务设计，但真实耗时下的体验需 D9 冒烟验证。

## 7. 下一步（P4）

- `providers/llm`：DeepSeek OpenAI 兼容接口、JSON 模式、Mock；
- 提示词版本化、Schema 校验、长转写切窗与去重；
- 三类学习内容 + 录音状态事务提交；
- 内容 API 与详情页知识点/待办/卡片 Tab；
- 待办勾选、卡片翻面自评；
- P4 合并前补事务回滚测试与 AC-05。