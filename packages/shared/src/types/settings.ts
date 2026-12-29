/**
 * 模型 API 配置（ASR / LLM）的前后端契约。
 *
 * 密钥只会单向流入后端：响应里永远是打码后的 `apiKeyMasked`，
 * 不存在任何返回明文密钥的字段；前端提交时用 `apiKey` 表示「要写入的新密钥」。
 */

export const PROVIDER_KINDS = ['llm', 'asr'] as const;

export type ProviderKind = (typeof PROVIDER_KINDS)[number];

/** llm = 内容整理；asr = 语音转写。 */
export const PROVIDER_KIND_LABELS: Record<ProviderKind, string> = {
  llm: '内容整理',
  asr: '语音转写',
};

export const PROVIDER_MODES = ['mock', 'openai-compatible'] as const;

export type ProviderModeName = (typeof PROVIDER_MODES)[number];

/** 密钥只允许可打印 ASCII（OpenAI 兼容供应商的凭证都是这种形态），排除空格与中文标点。 */
export const API_KEY_PATTERN = /^[\x21-\x7e]{1,200}$/;

export const SETTINGS_LIMITS = {
  baseUrl: 500,
  model: 200,
  apiKey: 200,
  /** 打码后最多展示的尾部字符数。 */
  maskedTail: 4,
} as const;

export interface ProviderSettingsDto {
  kind: ProviderKind;
  /** 当前实际生效的协议：mock 返回固定夹具，不会调用外部服务。 */
  mode: ProviderModeName;
  baseUrl: string;
  /** 已配置密钥的打码形式，例如 `sk-****ab12`；未配置时为 null。 */
  apiKeyMasked: string | null;
  model: string;
  /**
   * 密钥来源：
   * - none：未配置；
   * - env：来自 apps/server/.env（只读，需在界面保存或改文件才能变）；
   * - settings：来自网页保存的运行期配置（data/runtime-settings.json）。
   */
  apiKeySource: 'none' | 'env' | 'settings';
  /** 该配置是否齐备到可以真实调用；缺项说明见 issues。 */
  ready: boolean;
  /** 缺口的中文说明，用于界面就地提示。 */
  issues: string[];
}

export interface ModelSettingsDto {
  llm: ProviderSettingsDto;
  asr: ProviderSettingsDto;
  /** 网页配置文件的绝对路径之外，只给「是否可写」这类结论，不回传本机路径。 */
  persisted: boolean;
  /** 配置文件不可写时的原因（例如目录只读），界面据此提示改为编辑 .env。 */
  persistedError: string | null;
}

export interface UpdateTargetSettingsInput {
  /**
   * - mock：使用固定夹具；
   * - openai-compatible：真实调用；
   * - keep：保持当前 mode 不变（只想改地址/模型时用）。
   */
  mode: ProviderModeName | 'keep';
  baseUrl: string;
  /** 省略或 null 表示「沿用已保存的密钥」；空串表示清除密钥。 */
  apiKey?: string | null;
  model: string;
}

export interface UpdateModelSettingsInput {
  llm?: UpdateTargetSettingsInput;
  asr?: UpdateTargetSettingsInput;
}

export interface TestConnectionInput extends UpdateTargetSettingsInput {
  kind: ProviderKind;
}

export const CONNECTION_TEST_STATUSES = ['ok', 'failed', 'not_configured'] as const;

export type ConnectionTestStatus = (typeof CONNECTION_TEST_STATUSES)[number];

export interface TestConnectionResultDto {
  kind: ProviderKind;
  status: ConnectionTestStatus;
  /** 单行中文结论，直接展示给用户。 */
  message: string;
  /**
   * 失败的分类，用于前端决定提示语气（不是错误码，避免与服务端错误码混淆）。
   * `permission` 与 `auth` 分开：密钥有效但无权对该资源执行该操作（典型是拿对话模型调语音接口），
   * 报成「密钥无效」会把人引向换密钥这条错路。
   */
  reason:
    | 'auth'
    | 'permission'
    | 'model'
    | 'endpoint'
    | 'rate_limited'
    | 'network'
    | 'timeout'
    | 'response'
    | null;
  latencyMs: number | null;
  /** 本轮实际使用的模型名（来自既有配置时回显，方便确认测的是哪一项）。 */
  model: string | null;
}

/**
 * 打码展示：只保留尾部少量字符，其余替换为 `*`。
 * 长度不足 8 的密钥整串打码，避免「打码后能被反推」。
 */
export function maskApiKey(apiKey: string | null | undefined): string | null {
  const value = apiKey?.trim();
  if (!value) {
    return null;
  }
  if (value.length < 8) {
    return '****';
  }
  return `${value.slice(0, 3)}${'*'.repeat(4)}${value.slice(-SETTINGS_LIMITS.maskedTail)}`;
}
