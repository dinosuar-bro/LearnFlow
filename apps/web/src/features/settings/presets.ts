/**
 * 常见供应商预设。
 *
 * 只填「接口地址 + 模型名」这类容易记错的部分，密钥永远由用户自己粘贴。
 * 模型名会随供应商更新而变化，界面上仍允许手动修改，预设只是起点。
 */

export interface ProviderPreset {
  id: string;
  label: string;
  /** 匹配已填地址时用；换供应商换地址即可自动切换预设提示。 */
  host: string;
  baseUrl: string;
  models: string[];
  /** 是否需要提醒用户：该地址不支持语音转写。 */
  note?: string;
}

export const LLM_PRESETS: ProviderPreset[] = [
  {
    id: 'siliconflow',
    label: 'SiliconFlow（硅基流动）',
    host: 'api.siliconflow.cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['deepseek-ai/DeepSeek-V4-Flash', 'Qwen/Qwen3-8B', 'THUDM/GLM-4-9B-0414'],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    host: 'api.deepseek.com',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat'],
    note: 'DeepSeek 的地址不带 /v1 也可以，服务会自动拼成 {地址}/chat/completions。',
  },
  {
    id: 'moonshot',
    label: 'Moonshot（Kimi）',
    host: 'api.moonshot.cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k'],
  },
  {
    id: 'dashscope',
    label: '阿里云百炼（通义千问）',
    host: 'dashscope.aliyuncs.com',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    host: 'api.openai.com',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini'],
  },
];

export const ASR_PRESETS: ProviderPreset[] = [
  {
    id: 'siliconflow',
    label: 'SiliconFlow（硅基流动）',
    host: 'api.siliconflow.cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    models: ['FunAudioLLM/SenseVoiceSmall'],
    note: 'SenseVoiceSmall 只返回全文、不返回分段时间戳，转写可以正常用，但不能按句定位播放。',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    host: 'api.openai.com',
    baseUrl: 'https://api.openai.com/v1',
    models: ['whisper-1'],
  },
  {
    id: 'groq',
    label: 'Groq',
    host: 'api.groq.com',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: ['whisper-large-v3'],
  },
];

/** 按地址域名找预设；找不到返回 null（视为自定义供应商）。 */
export function matchPreset(presets: ProviderPreset[], baseUrl: string): ProviderPreset | null {
  if (!baseUrl.trim()) {
    return null;
  }
  return presets.find((preset) => baseUrl.includes(preset.host)) ?? null;
}