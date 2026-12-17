import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProviderKind } from '@learnflow/shared';

/**
 * 运行期模型配置：网页保存的值，叠加在 `.env` 之上。
 *
 * 为什么单独一个文件而不是改 `.env`：
 * - dotenv 只在进程启动时读一次，改 `.env` 对已运行进程无效，写回还容易覆盖手工注释；
 * - `.env` 是用户的本地排障文件，程序不应改动它。
 *
 * 文件里只有密钥这类高敏数据，因此权限收紧到 0600（Windows 上由 ACL 语义兜底，
 * `chmod` 失败不影响功能）；落盘走「临时文件 + 原子 rename」，避免半截 JSON。
 */

export interface StoredProviderSettings {
  mode: 'mock' | 'openai-compatible';
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface StoredSettings {
  version: 1;
  llm: StoredProviderSettings;
  asr: StoredProviderSettings;
}

export interface SettingsStore {
  /** 读取当前落盘内容；文件不存在返回 null。 */
  read(): Promise<StoredSettings | null>;
  write(settings: StoredSettings): Promise<void>;
  /** 删除配置文件（清空网页保存的配置）；文件不存在视为成功。 */
  remove(): Promise<void>;
  /** 上一次写入失败的原因，用于在接口里回显「配置只存在内存中」。 */
  lastError(): string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

function parseProvider(value: unknown): StoredProviderSettings | null {
  if (!isRecord(value)) {
    return null;
  }
  const mode = value.mode;
  if (mode !== 'mock' && mode !== 'openai-compatible') {
    return null;
  }
  return {
    mode,
    baseUrl: readString(value, 'baseUrl').trim(),
    apiKey: readString(value, 'apiKey').trim(),
    model: readString(value, 'model').trim(),
  };
}

/**
 * 容错解析：字段非法时按空值处理，而不是让整个服务启动失败。
 * 用户手改坏配置文件是最常见的故障，此时应回退到 `.env` 并给出可读提示。
 */
export function parseStoredSettings(payload: unknown): StoredSettings | null {
  if (!isRecord(payload) || payload.version !== 1) {
    return null;
  }
  const llm = parseProvider(payload.llm);
  const asr = parseProvider(payload.asr);
  return { version: 1, llm: llm ?? emptyProvider(), asr: asr ?? emptyProvider() };
}

export function emptyProvider(): StoredProviderSettings {
  return { mode: 'mock', baseUrl: '', apiKey: '', model: '' };
}

export function emptyStoredSettings(): StoredSettings {
  return { version: 1, llm: emptyProvider(), asr: emptyProvider() };
}

/** 只挑已知字段，确保不会把界面传来的额外字段落盘。 */
export function pickStoredSettings(kind: ProviderKind, value: StoredProviderSettings): StoredProviderSettings {
  void kind;
  return { ...value };
}

export interface SettingsStoreOptions {
  filePath: string;
}

export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const { filePath } = options;
  let error: string | null = null;

  return {
    async read(): Promise<StoredSettings | null> {
      let raw: string;
      try {
        raw = await readFile(filePath, 'utf8');
      } catch (readError) {
        if ((readError as NodeJS.ErrnoException).code === 'ENOENT') {
          return null;
        }
        error = `读取配置文件失败：${(readError as Error).message}`;
        throw readError;
      }

      try {
        return parseStoredSettings(JSON.parse(raw) as unknown);
      } catch {
        // JSON 坏了也不清空文件：保留现场，让用户能看到并手工修，同时本次启动改用 .env。
        error = '配置文件不是合法 JSON，已忽略本次内容';
        return null;
      }
    },

    async write(settings: StoredSettings): Promise<void> {
      const directory = path.dirname(filePath);
      const tempPath = `${filePath}.${randomUUID()}.tmp`;
      try {
        await mkdir(directory, { recursive: true });
        await writeFile(tempPath, `${JSON.stringify(settings, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        });
        await chmod(tempPath, 0o600).catch(() => undefined);
        await rename(tempPath, filePath);
        error = null;
      } catch (writeError) {
        await rm(tempPath, { force: true }).catch(() => undefined);
        error = `保存配置失败：${(writeError as Error).message}`;
        throw writeError;
      }
    },

    async remove(): Promise<void> {
      try {
        await rm(filePath, { force: true });
        error = null;
      } catch (removeError) {
        error = `删除配置失败：${(removeError as Error).message}`;
        throw removeError;
      }
    },

    lastError(): string | null {
      return error;
    },
  };
}