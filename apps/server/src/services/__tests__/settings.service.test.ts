import { describe, expect, it } from 'vitest';
import { maskApiKey } from '@learnflow/shared';
import { emptyStoredSettings, type SettingsStore, type StoredSettings } from '../settings-store.service.js';
import { createSettingsService, describeIssues, normalizeBaseUrl } from '../settings.service.js';

const SECRET = 'sk-secret-do-not-leak-1234';

function memoryStore(): SettingsStore & { current: StoredSettings | null; writes: number } {
  const state = {
    current: null as StoredSettings | null,
    writes: 0,
    error: null as string | null,
    async read() {
      return state.current;
    },
    async write(value: StoredSettings) {
      state.current = value;
      state.writes += 1;
    },
    async remove() {
      state.current = null;
      state.writes += 1;
    },
    lastError() {
      return state.error;
    },
  };
  return state;
}

function realSettings(): StoredSettings {
  return {
    version: 1,
    llm: {
      mode: 'openai-compatible',
      baseUrl: 'https://api.siliconflow.cn/v1',
      apiKey: SECRET,
      model: 'deepseek-ai/DeepSeek-V4-Flash',
    },
    asr: {
      mode: 'openai-compatible',
      baseUrl: 'https://api.siliconflow.cn/v1',
      apiKey: SECRET,
      model: 'FunAudioLLM/SenseVoiceSmall',
    },
  };
}

// 注意：这些用例断言的是运行期配置本身，不依赖 .env 里的值；
// 需要「回退 .env」的断言只检查 mode，测试进程里默认为 mock。

describe('normalizeBaseUrl', () => {
  it.each([
    ['https://api.deepseek.com/', 'https://api.deepseek.com'],
    ['https://api.deepseek.com/v1/', 'https://api.deepseek.com/v1'],
    ['https://api.deepseek.com/v1/chat/completions', 'https://api.deepseek.com/v1'],
    [' https://api.siliconflow.cn/v1/audio/transcriptions ', 'https://api.siliconflow.cn/v1'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeBaseUrl(input)).toBe(expected);
  });

  it('不误改形似端点的合法路径', () => {
    expect(normalizeBaseUrl('https://gateway.example/v1/chat/completions/extra')).toBe(
      'https://gateway.example/v1/chat/completions/extra',
    );
  });
});

describe('maskApiKey', () => {
  it('只保留头 3 位与尾 4 位', () => {
    expect(maskApiKey('sk-abcdefghijklmn')).toBe('sk-****klmn');
  });

  it('空值与过短密钥不会暴露原文', () => {
    expect(maskApiKey('')).toBeNull();
    expect(maskApiKey(null)).toBeNull();
    expect(maskApiKey('short')).toBe('****');
    expect(maskApiKey('abcdefg')).toBe('****');
  });
});

describe('settings service', () => {
  it('配置齐备时 ready 为 true 且不返回明文密钥', async () => {
    const store = memoryStore();
    store.current = realSettings();
    const settings = createSettingsService({ store });
    await settings.bootstrap();

    const dto = settings.getDto();
    expect(dto.llm).toMatchObject({
      mode: 'openai-compatible',
      ready: true,
      apiKeyMasked: 'sk-****1234',
      apiKeySource: 'settings',
      model: 'deepseek-ai/DeepSeek-V4-Flash',
    });
    expect(dto.asr.ready).toBe(true);
    expect(JSON.stringify(dto)).not.toContain(SECRET);
  });

  it('缺密钥时给出可读缺口，ready 为 false', async () => {
    const store = memoryStore();
    store.current = {
      ...realSettings(),
      llm: { mode: 'openai-compatible', baseUrl: 'https://api.deepseek.com', apiKey: '', model: 'deepseek-chat' },
    };
    const settings = createSettingsService({ store });
    await settings.bootstrap();

    const dto = settings.getDto();
    expect(dto.llm.ready).toBe(false);
    expect(dto.llm.apiKeyMasked).toBeNull();
    expect(dto.llm.issues).toContain('请填写 API 密钥');
  });

  it('mock 模式即使填了地址也不算 ready，且不提示缺口', async () => {
    const store = memoryStore();
    store.current = { ...emptyStoredSettings(), llm: { mode: 'mock', baseUrl: '', apiKey: '', model: '' } };
    const settings = createSettingsService({ store });
    await settings.bootstrap();

    const dto = settings.getDto();
    expect(dto.llm).toMatchObject({ mode: 'mock', ready: false, issues: [], apiKeySource: 'none' });
  });

  it('保存时校验缺失字段并拒绝写盘', async () => {
    const store = memoryStore();
    const settings = createSettingsService({ store });

    await expect(
      settings.update({
        llm: { mode: 'openai-compatible', baseUrl: '不是地址', apiKey: 'too-short', model: '' },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(store.writes).toBe(0);

    const error = await settings
      .update({ llm: { mode: 'openai-compatible', baseUrl: '', apiKey: SECRET, model: '' } })
      .then(
        () => null,
        (rejected: { details?: Array<{ field?: string; message: string }> }) => rejected,
      );
    expect(error?.details?.map((item) => item.field)).toEqual(['llm.baseUrl', 'llm.model']);
    expect(store.writes).toBe(0);
  });

  it('密钥里带空格时明确拒绝', async () => {
    const settings = createSettingsService({ store: memoryStore() });
    await expect(
      settings.update({
        llm: { mode: 'openai-compatible', baseUrl: 'https://api.deepseek.com', apiKey: 'sk a b c d e f g', model: 'm' },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('保存后生效，未提交密钥时沿用旧密钥', async () => {
    const store = memoryStore();
    store.current = realSettings();
    const settings = createSettingsService({ store });
    await settings.bootstrap();

    const dto = await settings.update({
      llm: { mode: 'keep', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
    });

    expect(dto.llm.model).toBe('deepseek-chat');
    expect(dto.llm.apiKeyMasked).toBe('sk-****1234');
    expect(settings.resolve('llm').settings.apiKey).toBe(SECRET);
    expect(store.current?.asr.mode).toBe('openai-compatible');
  });

  it('传空串表示清除密钥，并回到未就绪', async () => {
    const store = memoryStore();
    store.current = realSettings();
    const settings = createSettingsService({ store });
    await settings.bootstrap();

    const current = settings.getDto();
    const dto = await settings.update({
      llm: { mode: 'keep', baseUrl: current.llm.baseUrl, model: current.llm.model, apiKey: '' },
    });
    expect(dto.llm.apiKeyMasked).toBeNull();
    expect(dto.llm.ready).toBe(false);
    expect(dto.llm.issues).toContain('请填写 API 密钥');
  });

  it('真实模式下地址为空会被拒绝（界面始终提供默认地址，避免走到这里）', async () => {
    const settings = createSettingsService({ store: memoryStore() });
    await expect(
      settings.update({ llm: { mode: 'openai-compatible', baseUrl: '', apiKey: SECRET, model: 'deepseek-chat' } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('合并时地址为空会回落到默认地址，界面不会出现空地址', async () => {
    const settings = createSettingsService({ store: memoryStore() });
    await settings.bootstrap();
    // mock 模式下地址不参与调用，但界面仍需一个可编辑的起点。
    expect(settings.getDto().asr.baseUrl).toMatch(/^https:\/\//u);
  });

  it('清除配置后回到 .env（测试环境为 mock）', async () => {
    const store = memoryStore();
    store.current = realSettings();
    const settings = createSettingsService({ store });
    await settings.bootstrap();

    const dto = await settings.clear();
    expect(dto.persisted).toBe(false);
    expect(store.current).toBeNull();
    expect(dto.llm.mode).toBe('mock');
  });

  it('写盘失败时内存值仍生效，并返回可解释的错误', async () => {
    const store = memoryStore();
    const failing: SettingsStore = {
      ...store,
      async write() {
        throw new Error('EACCES: permission denied');
      },
      lastError: () => '保存配置失败：EACCES',
    };
    const settings = createSettingsService({ store: failing });

    await expect(
      settings.update({
        llm: { mode: 'openai-compatible', baseUrl: 'https://api.deepseek.com', apiKey: SECRET, model: 'deepseek-chat' },
      }),
    ).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });

    expect(settings.getDto().llm.mode).toBe('openai-compatible');
    expect(settings.getDto().persisted).toBe(false);
  });

  it('配置文件损坏时回退 .env，并在 DTO 里说明原因', async () => {
    const broken: SettingsStore = {
      async read() {
        return null;
      },
      async write() {
        throw new Error('unused');
      },
      async remove() {
        throw new Error('unused');
      },
      lastError: () => '配置文件不是合法 JSON，已忽略本次内容',
    };
    const settings = createSettingsService({ store: broken });
    await settings.bootstrap();

    expect(settings.getDto().persisted).toBe(false);
    expect(settings.getDto().persistedError).toContain('JSON');
    expect(settings.getDto().llm.mode).toBe('mock');
  });

  it('describeIssues 拒绝带账号密码的地址', () => {
    const issues = describeIssues('llm', {
      mode: 'openai-compatible',
      baseUrl: 'https://user:pass@api.deepseek.com/v1',
      apiKey: SECRET,
      model: 'deepseek-chat',
    });
    expect(issues[0]).toContain('账号密码');
  });

  it('describeIssues 发现语音模型填成了对话模型', () => {
    const issues = describeIssues('asr', {
      mode: 'openai-compatible',
      baseUrl: 'https://api.siliconflow.cn/v1',
      apiKey: SECRET,
      model: 'deepseek-ai/DeepSeek-V4-Flash',
    });
    expect(issues[0]).toContain('对话模型');
    expect(issues[0]).toContain('SenseVoiceSmall');
  });

  it('describeIssues 不误伤语音模型与自定义模型名', () => {
    for (const model of ['FunAudioLLM/SenseVoiceSmall', 'whisper-1', 'whisper-large-v3']) {
      expect(
        describeIssues('asr', {
          mode: 'openai-compatible',
          baseUrl: 'https://api.siliconflow.cn/v1',
          apiKey: SECRET,
          model,
        }),
      ).toEqual([]);
    }
  });

  it('LLM 用对话模型时不报「对话模型」提示', () => {
    expect(
      describeIssues('llm', {
        mode: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: SECRET,
        model: 'deepseek-chat',
      }),
    ).toEqual([]);
  });
});
