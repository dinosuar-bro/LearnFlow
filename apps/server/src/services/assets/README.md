# 连接测试探针音频

`asr-probe.mp3` 是「测试连接」发给语音模型的样例音频，内容为一句中文讲解：

> 线性表可以用顺序存储实现，也可以用链式存储实现。

## 为什么要专门准备样例

早先的探针是 0.5 秒静音。真实模型对静音的响应是 **200 + 空文本**（SenseVoiceSmall、Qwen3-ASR）
或 **200 + 空分段列表**（星火 ASR），与「服务不可用」形状相同，于是测试结果随模型变化而误报。
用共振峰合成的「假语音」同样不行：实测各模型一致识别为空，反而是不能用的模型返回了文字。

结论：**只有真实语音**才能让「测试连接通过」等价于「这个模型真的能用」。

## 规格

| 项 | 值 |
| --- | --- |
| 时长 | 2.0 秒 |
| 采样率 / 声道 | 16 kHz / 单声道 |
| 编码 | MP3 24 kbps |
| 体积 | 约 6.5 KB（base64 内联进 `services/asr-probe.ts`） |

体积必须小：这段音频以 base64 形式内联进源码，因为 `tsc` 不搬运非 TS 资产，
`dist` 构建下按路径读 wav 会失效。改音频后需同步重新生成 `asr-probe.ts` 里的 base64。

## 重建步骤

```powershell
# 1. 合成一句真实中文语音（任何 TTS 均可，这里用项目已接入的 SiliconFlow）
# 2. 转成 16 kHz 单声道 mp3
ffmpeg -i 原始音频.wav -b:a 24k -ac 1 -ar 16000 asr-probe.mp3
# 3. 把 base64 写回 src/services/asr-probe.ts 的 PROBE_MP3_BASE64
```

替换后务必用真实模型复测一遍，确认清单里每个模型都返回非空转写：

```powershell
pnpm --filter server test -- provider-connection-test
```