# P3.5 实施记录：音频预处理（FFmpeg）

- 文档编号：LF-IMPL-P3-5-001
- 实施日期：2026-12-13
- 对应需求：`docs/developments.md` 原「1.3 明确不做」中的「降噪/转码」提前落地
- 关联计划：`docs/plans/ffmpeg-audio-preprocess.md`
- 状态：已实现并通过本机验证；默认关闭（`AUDIO_PROVIDER=none`），开启后走完整链路

## 1. 结论

在「上传落盘 → ASR 转写」之间加入了可选的音频预处理层，用于降低 ASR 的调用耗时与成本：

- **转码**：把 mp3/m4a/wav/webm 统一转成 ASR 友好的 16 kHz 单声道 wav（也可选 mp3/webm）；
- **降噪**：80 Hz 高通去低频轰鸣 + `afftdn` 抑制稳态底噪；
- **切分**：按静音对齐切成不超过 `AUDIO_SEGMENT_SECONDS` 的片段，再逐段送 ASR；
- **可禁用**：`AUDIO_PROVIDER=none`（默认）时完全跳过预处理，行为与接入前一致。

本机验证结果（2026-12-13）：

| 验证项 | 结果 |
| --- | --- |
| 全量门禁 | `typecheck`、`lint`、`build`、`test` 全部通过 |
| 服务端测试 | 171 个通过（新增 32 个） |
| 真实 FFmpeg 集成测试 | 4 个通过（转码、切分、mp3、错误分类） |
| 真实服务进程链路 | 35 秒 mp3 → 6 个切片 → 转写 24 段 → `ready` |
| 预处理体积变化 | 40 秒 44.1 kHz 立体声 mp3（641 KB）→ 16 kHz 单声道 wav（1.27 MB）；同内容 mp3 输出约 24 KB/6s |
| 临时文件 | 转写结束后 `storage/tmp/preprocess-<id>` 已清理，原始上传文件未被改写 |

## 2. 交付内容

### 2.1 处理链路

```text
statAudioFile(原始文件)
  → [AUDIO_PROVIDER=local-ffmpeg] ffmpeg 探测时长（-i，解析 stderr Duration）
  → silencedetect 找静音（-35 dB，≥0.6s）
  → planCuts 按静音对齐切窗（每段 ≤ AUDIO_SEGMENT_SECONDS）
  → 逐段转码：highpass=80 → afftdn=nf=-25 → aresample=16000 → mono → pcm_s16le
  → 逐段 ASR（每段独立调用，MIME 用产物格式）
  → mergeChunkTranscriptions 加上切片偏移合并
  → 分段强校验 → 事务写入 → transcribing → transcribed
  → finally 清理 storage/tmp/preprocess-<recordingId>
```

### 2.2 模块

| 文件 | 内容 |
| --- | --- |
| `apps/server/src/providers/audio/types.ts` | `AudioProcessor` 契约、输出格式、错误类型与失败分类 |
| `apps/server/src/providers/audio/ffmpeg.provider.ts` | 本地 FFmpeg 实现：进程调用、超时、错误分类、静音解析、切分规划 |
| `apps/server/src/providers/audio/mock.provider.ts` | 测试用直通实现 |
| `apps/server/src/providers/audio/index.ts` | 工厂、`resolveBundledFfmpegPath`、环境变量装配 |
| `apps/server/src/services/transcription.service.ts` | 接入预处理、多切片转写与合并、临时目录清理、错误映射 |
| `apps/server/src/config/env.ts` | 新增 `AUDIO_*` 与 `FFMPEG_PATH` 读取，补 `readBoolean` |
| `apps/server/src/app.ts` | `audioProcessor` 注入点（显式 `null` 即关闭） |
| `apps/server/src/__tests__/support/api-test-context.ts` | 测试默认关闭预处理，不依赖本机 ffmpeg |

### 2.3 配置

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `AUDIO_PROVIDER` | `none` | `none` \| `local-ffmpeg` |
| `FFMPEG_PATH` | 空 | 留空用 `@ffmpeg-installer/ffmpeg` 自带二进制 |
| `AUDIO_OUTPUT_FORMAT` | `wav` | `wav` \| `mp3` \| `webm` |
| `AUDIO_SAMPLE_RATE` | `16000` | 8000～48000 |
| `AUDIO_CHANNELS` | `1` | 1 或 2 |
| `AUDIO_DENOISE` | `true` | `true`/`false` |
| `AUDIO_SEGMENT_SECONDS` | `300` | 0 表示不切分 |
| `AUDIO_TIMEOUT_MS` | `120000` | 单次 ffmpeg 调用超时 |

### 2.4 错误映射

| `AudioProcessorError.kind` | 自动重试 | 错误码 | 用户可见文案 |
| --- | --- | --- | --- |
| `timeout` | 是 | `PROCESSING_FAILED` | 音频预处理超时，请稍后重试 |
| `process_failed` | 是 | `PROCESSING_FAILED` | 音频预处理失败，请稍后重试 |
| `missing_binary` | 否 | `PROCESSING_FAILED` | 服务端未就绪：找不到 FFmpeg，请联系管理员 |
| `unsupported` | 否 | `UNSUPPORTED_MEDIA_TYPE` | 音频编码不受支持，无法预处理 |
| `unreadable` | 否 | `PROCESSING_FAILED` | 音频文件不可读，无法预处理 |
| `invalid_output` | 是 | `PROCESSING_FAILED` | 音频预处理失败，请稍后重试 |

重试沿用既有策略（2s/8s/20s，最多 3 次）；每次重试会重新预处理，保证不会复用半成品。

## 3. 关键设计取舍

| 决策 | 选择 | 理由 |
| --- | --- | --- |
| 二进制来源 | `@ffmpeg-installer/ffmpeg@1.1.0` | 安装即得、跨机器一致，符合用户偏好；缺点是 FFmpeg 4.1（2018）且上游 Zeranoe 已关站，见下方风险 |
| 是否用 ffprobe | 不用 | 只装 `ffmpeg` 一个包；`ffmpeg -i` 的 stderr 已含 Duration，省一个依赖与一次 spawn |
| 切分依据 | `silencedetect` + 窗口裁剪 | 在停顿处切不会截断词；静音横跨窗口时取交集中心，避免越界 |
| 切分失败 | 降级为按时长硬切 | 静音检测只是优化项，不能因为它失败阻断转写 |
| 多切片失败 | 整体失败重试 | 避免写入半份转写；重试成本可接受（任务串行） |
| 预处理产物落点 | `UPLOAD_DIR/tmp/preprocess-<id>` | 沿用已有 tmp 约定；`finally` 清理，不污染正式录音目录 |
| 默认值 | `none` | 不改变既有行为；测试与未装 FFmpeg 的环境照常工作 |

## 4. 已知限制与风险

1. **FFmpeg 版本老旧**：`@ffmpeg-installer/*` 的 win32-x64 为 `4.1`（20181217），下载源 Zeranoe 已停止服务，二进制靠 npm 包分发。当前镜像可用，但长期需要迁移到 `ffmpeg-static`（6.1.1、GPL-3.0、安装时联网下载）或在部署环境装系统 FFmpeg 并用 `FFMPEG_PATH` 指向。
2. **只有 ffmpeg 没有 ffprobe**：时长来自解析 stderr，格式异常时返回 `null` 并退化为「不切分」，仍能转码。
3. **切分后 ASR 调用次数增加**：单次调用等待更短、易并行，但总请求数变多；若供应商按次计费，需评估 `AUDIO_SEGMENT_SECONDS` 取值。
4. **wav 产物体积偏大**：16 kHz 单声道 PCM 约为源 mp3 的 2 倍。对体积敏感时把 `AUDIO_OUTPUT_FORMAT` 设为 `mp3`（32 kbps）。
5. **不支持说话人分离、也不做响度归一化**：后者可按需追加 `loudnorm` 滤镜。
6. **Windows 沙箱/无子进程权限的环境**：ffmpeg 依赖 `spawn`，受限沙箱下会失败；测试用 `spawnImpl` 注入或跳过真实集成测试。

## 5. 验证方法（PowerShell）

```powershell
Set-Location D:\vscode\deepseek-harness\LearnFlow

pnpm install                     # 安装 @ffmpeg-installer/ffmpeg
pnpm typecheck
pnpm lint
pnpm test                        # 含真实 ffmpeg 集成测试

# 开启预处理后跑一次真实链路
$env:AUDIO_PROVIDER = "local-ffmpeg"
$env:AUDIO_SEGMENT_SECONDS = "300"
pnpm --filter server dev
```

上传一段含停顿的 mp3，服务端日志应出现：

```json
{"message":"transcription_succeeded","chunkCount":5,"sourceDurationMs":40050,"processedBytes":1275414,...}
```

`audioProcessor` 字段会显示 `local-ffmpeg`；若显示 `none` 说明预处理未开启。

## 6. 后续可做

- [ ] 把 ASR 调用改为多切片并行（当前串行），进一步缩短长音频耗时
- [ ] 需要时追加 `loudnorm` 响度归一化与去齿音
- [ ] 评估 `ffmpeg-static` 迁移，替换 4.1 旧二进制
- [ ] 把预处理耗时与体积写入 `Recording`，便于成本对照