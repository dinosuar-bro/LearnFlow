import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSettingsStore,
  emptyStoredSettings,
  parseStoredSettings,
  type StoredSettings,
} from '../settings-store.service.js';

let directory: string;
let filePath: string;

const sample: StoredSettings = {
  version: 1,
  llm: {
    mode: 'openai-compatible',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKey: 'sk-test-1234567890',
    model: 'deepseek-ai/DeepSeek-V4-Flash',
  },
  asr: { mode: 'mock', baseUrl: '', apiKey: '', model: '' },
};

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'learnflow-settings-'));
  filePath = join(directory, 'runtime-settings.json');
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe('settings store', () => {
  it('文件不存在时读取返回 null，不抛错', async () => {
    const store = createSettingsStore({ filePath });
    await expect(store.read()).resolves.toBeNull();
    expect(store.lastError()).toBeNull();
  });

  it('写入后可原样读回，并以 0600 权限落盘', async () => {
    const store = createSettingsStore({ filePath });
    await store.write(sample);

    await expect(store.read()).resolves.toEqual(sample);
    expect(JSON.parse(readFileSync(filePath, 'utf8'))).toEqual(sample);

    if (process.platform !== 'win32') {
      // Windows 上 chmod 不改变 ACL，权限断言只在 POSIX 平台有意义。
      expect(statSync(filePath).mode & 0o777).toBe(0o600);
    }
  });

  it('写入后目录中不残留临时文件', async () => {
    const store = createSettingsStore({ filePath });
    await store.write(sample);
    await store.write(sample);

    const { readdirSync } = await import('node:fs');
    expect(readdirSync(directory)).toEqual(['runtime-settings.json']);
  });

  it('remove 删除文件，重复调用不报错', async () => {
    const store = createSettingsStore({ filePath });
    await store.write(sample);
    await store.remove();
    await expect(store.read()).resolves.toBeNull();
    await expect(store.remove()).resolves.toBeUndefined();
  });

  it('JSON 损坏时返回 null 并记录原因，但保留原文件', async () => {
    writeFileSync(filePath, '{ this is not json', 'utf8');
    const store = createSettingsStore({ filePath });

    await expect(store.read()).resolves.toBeNull();
    expect(store.lastError()).toContain('JSON');
    expect(readFileSync(filePath, 'utf8')).toBe('{ this is not json');
  });

  it('解析会丢弃未知字段，非法 mode 回退为空配置', () => {
    const parsed = parseStoredSettings({
      version: 1,
      llm: {
        mode: 'openai-compatible',
        baseUrl: ' https://api.deepseek.com ',
        apiKey: ' sk-abc ',
        model: 'deepseek-chat',
        injected: 'ignore-me',
      },
      asr: { mode: 'nonsense' },
    });

    expect(parsed?.llm).toEqual({
      mode: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-abc',
      model: 'deepseek-chat',
    });
    expect(parsed?.asr).toEqual({ mode: 'mock', baseUrl: '', apiKey: '', model: '' });
    expect(JSON.stringify(parsed)).not.toContain('ignore-me');
  });

  it('版本号不符时整份配置视为无效', () => {
    expect(parseStoredSettings({ version: 2, llm: {}, asr: {} })).toBeNull();
    expect(parseStoredSettings(null)).toBeNull();
  });

  it('空配置结构可安全序列化与解析', () => {
    const empty = emptyStoredSettings();
    expect(parseStoredSettings(JSON.parse(JSON.stringify(empty)))).toEqual(empty);
  });
});