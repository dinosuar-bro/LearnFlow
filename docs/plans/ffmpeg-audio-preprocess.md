# 计划：引入 FFmpeg 做音频预处理

- 文档编号：LF-PLAN-AUDIO-001
- 提出日期：2026-12-13
- 状态：**已实施**，实施记录见 `docs/implementation/p3-5-audio-preprocess.md`
- 决策人：项目所有者（通过对话确认）

## 1. 背景与目标

当前链路是「上传落盘 → 直接把原始文件送 ASR」。课堂录音常见问题：格式杂（m4a/webm）、采样率高（44.1/48 kHz）、立体声、含空调/桌面震动底噪、存在大量停顿。
这些都让 ASR 更慢、更贵，且精度未必更好。

目标：在送 ASR 之前统一转码、降噪、按静音切分，**降低 ASR 调用耗时与成本**，并保证不改变「上传—转写—结构化」主链路语义。

## 2. 需求确认（2026-12-13）

| 问题 | 结论 |
| --- | --- |
| FFmpeg 用途 | 转码兼容格式 + 切分 + 降噪，达到预处理应有效果 |
| 依赖方式 | 倾向于 npm 包自带二进制（方案 B） |
| 是否支持禁用 | 支持，`AUDIO_PROVIDER=none` 时跳过，方便开发测试 |
| 验收标准 | 最终版本需配合 ffmpeg 成功运行 |
| 文档要求 | 修改相关文档，保存计划与记录 |

## 3. 方案对比与选择

| 方案 | 做法 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- | --- |
| A 系统依赖 | 用户装 FFmpeg 进 PATH | 简单 | 环境不统一，部署要额外文档 | 不采用（保留 `FFMPEG_PATH` 逃生口） |
| **B npm 自带** | `@ffmpeg-installer/ffmpeg` | 安装即用、跨机一致 | 版本老（4.1/2018）、体积 60 MB | **采用** |
| B2 npm 自带 | `ffmpeg-static` | 版本新（6.1.1） | GPL-3.0；安装时联网下载，国内易失败 | 备选，见风险 |
| C wasm | `@ffmpeg/ffmpeg` | 无需系统安装 | 性能差、大文件 OOM | 不采用 |

最终选择：`@ffmpeg-installer/ffmpeg@1.1.0`，并保留 `FFMPEG_PATH` 覆盖能力。

## 4. 架构设计

按既有分层，预处理属于「外部能力」，放 `providers/audio/`，与 ASR、LLM 平级：

```text
apps/server/src/providers/
├─ asr/     （已有）
├─ llm/     （已有）
└─ audio/   （本次新增）
   ├─ types.ts            契约：AudioProcessor / AudioProcessResult / AudioProcessorError
   ├─ ffmpeg.provider.ts  本地实现：spawn、超时、错误分类、静音解析、切分规划
   ├─ mock.provider.ts    测试直通实现
   └─ index.ts            工厂 + 环境变量装配 + resolveBundledFfmpegPath
```

约束：

- provider 不写数据库、不推进录音状态，只做「文件 → 文件 + 切片信息」；
- 超时/进程失败通过 `retryable` 交回 service 层，复用既有 2s/8s/20s 重试策略；
- 临时产物一律放 `UPLOAD_DIR/tmp/preprocess-<recordingId>` 并清理。

## 5. 配置项

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `AUDIO_PROVIDER` | `none` | `none` \| `local-ffmpeg` |
| `FFMPEG_PATH` | 空 | 留空用 npm 包自带二进制 |
| `AUDIO_OUTPUT_FORMAT` | `wav` | `wav` \| `mp3` \| `webm` |
| `AUDIO_SAMPLE_RATE` | `16000` | ASR 通用采样率 |
| `AUDIO_CHANNELS` | `1` | 课堂录音无需立体声 |
| `AUDIO_DENOISE` | `true` | 高通 + afftdn |
| `AUDIO_SEGMENT_SECONDS` | `300` | 0 表示不切分 |
| `AUDIO_TIMEOUT_MS` | `120000` | 单次 ffmpeg 超时 |

## 6. 实施步骤与完成情况

| # | 步骤 | 状态 |
| --- | --- | --- |
| 1 | 确认依赖可用性与 ffmpeg 能力（afftdn/silencedetect/libmp3lame/libopus） | ✅ |
| 2 | 新建 `providers/audio/`（types / ffmpeg / mock / index） | ✅ |
| 3 | `env.ts` 与 `.env.example` 增加 `AUDIO_*`、`FFMPEG_PATH` | ✅ |
| 4 | `transcription.service.ts` 接入：预处理 → 多切片转写 → 偏移合并 → 清理 | ✅ |
| 5 | `app.ts` 注入点，测试上下文默认关闭预处理 | ✅ |
| 6 | 单元测试（纯函数、工厂、合并）+ 真实 ffmpeg 集成测试 | ✅ |
| 7 | 端到端测试（假处理器验证链路接入） | ✅ |
| 8 | 本机真实运行：真实服务进程 + 真实 mp3 | ✅ |
| 9 | 全量门禁：typecheck / lint / build / test | ✅ |
| 10 | 文档：本计划 + 实施记录 + AGENTS.md 同步 | ✅ |

## 7. 验收标准

- [x] `AUDIO_PROVIDER=none` 时行为与接入前完全一致（171 个既有 + 新增测试全绿）；
- [x] `AUDIO_PROVIDER=local-ffmpeg` 时真实音频能完成转码、降噪、切分并转写入库；
- [x] 切片时间偏移正确合并，播放器定位可用；
- [x] 预处理失败时录音进入 `failed`，错误码与中文文案合理，不写半份转写；
- [x] 临时产物清理，原始上传文件不被改写；
- [x] `pnpm typecheck`、`pnpm lint`、`pnpm build`、`pnpm test` 全部通过。

## 8. 风险与回滚

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| FFmpeg 4.1 过旧 | 新编码/滤镜不支持 | 需要时切 `ffmpeg-static` 或用 `FFMPEG_PATH` 指向系统新版 |
| 镜像拿不到 win32 二进制 | 安装失败 | 设置 `FFMPEG_PATH` 指向本机 ffmpeg |
| 切分后请求数增加 | 按次计费成本上升 | 调大 `AUDIO_SEGMENT_SECONDS` 或设 0 关闭切分 |
| wav 体积变大 | 磁盘/上传带宽 | 改 `AUDIO_OUTPUT_FORMAT=mp3` |

**回滚方式**：把 `AUDIO_PROVIDER` 设回 `none` 即恢复原行为，无需改代码；彻底移除时删除 `providers/audio/`、`audioProcessor` 注入点与 `AUDIO_*` 配置即可。

## 9. 后续计划

- [ ] 多切片并行调用 ASR
- [ ] 可选 `loudnorm` 响度归一化
- [ ] 评估迁移 `ffmpeg-static`
- [ ] 把预处理耗时/体积落库，用于成本对照