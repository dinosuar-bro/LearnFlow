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
  /** 提醒「该模型没有时间戳」等能力限制：只有模型名命中时才显示，换模型自动收起。 */
  modelNotes?: ModelNote[];
}

export interface ModelNote {
  /** 命中的模型名片段（小写比较），要足够具体，避免「不支持分段的模型」误伤同名系列。 */
  match: string;
  text: string;
}

export const LLM_PRESETS: ProviderPreset[] = [
  {
    id: 'siliconflow',
    label: 'SiliconFlow（硅基流动）',
    host: 'api.siliconflow.cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    // 只收实测能接受 response_format=json_object 的对话模型：抽取链路固定发送该参数，
    // 不支持它的模型（如 zai-org/GLM-4.5-Air）会直接 400，放进列表只会让人踩坑。
    // Qwen3.5 / 3.6 / Qwen3-8B 实测每次都在 20 秒超时（思考模式 + json_object 不出结果），同样剔除。
    models: [
      'deepseek-ai/DeepSeek-V4-Flash',
      'deepseek-ai/DeepSeek-V4.1-Flash',
      'deepseek-ai/DeepSeek-V4-Pro',
      'deepseek-ai/DeepSeek-V3.2',
      'deepseek-ai/DeepSeek-V3.1-Terminus',
      'Qwen/Qwen3-32B',
      'THUDM/GLM-4-32B-0414',
      'THUDM/GLM-4-9B-0414',
    ],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    host: 'api.deepseek.com',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    modelNotes: [
      {
        match: 'deepseek',
        text: 'DeepSeek 的地址不带 /v1 也可以，服务会自动拼成 {地址}/chat/completions。',
      },
    ],
  },
  {
    id: 'moonshot',
    label: 'Moonshot（Kimi）',
    host: 'api.moonshot.cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k', 'kimi-k2-turbo-preview'],
  },
  {
    id: 'dashscope',
    label: '阿里云百炼（通义千问）',
    host: 'dashscope.aliyuncs.com',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-plus', 'qwen-turbo', 'qwen-max', 'qwen-long'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    host: 'api.openai.com',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  },
];

export const ASR_PRESETS: ProviderPreset[] = [
  {
    id: 'siliconflow',
    label: 'SiliconFlow（硅基流动）',
    host: 'api.siliconflow.cn',
    baseUrl: 'https://api.siliconflow.cn/v1',
    // 清单只用真实中文语音实测通过的模型：Xing-Audio4.0-ASR-Preview 对任何真实语音都返回 422，
    // Qwen3-ASR 不支持 verbose_json（400），两者已剔除，不放进来让人选。
    // 排在最前的 XingChenASR-V3.2 同时满足「带时间戳」与「免费额度」，是默认推荐。
    models: [
      'XingChenAGI/XingChenASR-V3.2',
      'XingChenAGI/XingChenASR-V3.2-Ultra',
      'XingChenAGI/XingChenASR-Diarize-V3.0',
      'FunAudioLLM/SenseVoiceSmall',
    ],
    modelNotes: [
      {
        match: 'sensevoicesmall',
        text: 'SenseVoiceSmall 只返回全文、不返回分段时间戳：转写能用，但不能按句定位播放。想要逐句定位请改用 XingChenASR-V3.2。',
      },
      {
        match: 'diarize',
        text: '说话人分离模型会把每段标上「1: / 2:」发言者序号，并切成较碎的句子；单人说课时用 XingChenASR-V3.2 更合适。',
      },
    ],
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
    models: ['whisper-large-v3', 'whisper-large-v3-turbo'],
  },
];

/** 按地址域名找预设；找不到返回 null（视为自定义供应商）。 */
export function matchPreset(presets: ProviderPreset[], baseUrl: string): ProviderPreset | null {
  if (!baseUrl.trim()) {
    return null;
  }
  return presets.find((preset) => baseUrl.includes(preset.host)) ?? null;
}

/**
 * 取当前模型适用的提醒；地址与模型名都必须命中。
 * 自定义模型名（预设列表外、用户手填）一律不放行，宁可少提醒也不误报。
 */
export function modelNotesFor(presets: ProviderPreset[], baseUrl: string, model: string): string[] {
  const preset = matchPreset(presets, baseUrl);
  const normalized = model.trim().toLowerCase();
  if (!preset?.modelNotes || !normalized) {
    return [];
  }
  return preset.modelNotes
    .filter((note) => normalized.includes(note.match))
    .map((note) => note.text);
}
