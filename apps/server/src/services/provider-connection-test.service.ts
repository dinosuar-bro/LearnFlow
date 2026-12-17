import { rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  PROVIDER_KIND_LABELS,
  type TestConnectionResultDto,
  type ProviderKind,
} from '@learnflow/shared';
import { env } from '../config/env.js';
import { logger, toLogError } from '../lib/logger.js';
import { parseExtractionResult } from '../lib/schema/extraction.js';
import {
  AsrProviderError,
  createAsrProvider,
  type AsrProvider,
} from '../providers/asr/index.js';
import {
  LlmProviderError,
  createLlmProvider,
  type LlmProvider,
} from '../providers/llm/index.js';
import type { StoredProviderSettings } from './settings-store.service.js';

/**
 * 「测试连接」：用与正式任务相同的 provider 代码发一次最小请求。
 *
 * 为什么不复用正式链路：
 * - LLM 用真实抽取 Schema 校验输出，能提前暴露「模型不支持 json_object」「模型名写错」，
 *   这两类是配置界面最常见的失败，只有真调一次才看得出来；
 * - ASR 用 0.5 秒静音 WAV 走一次 `/audio/transcriptions`，只验证鉴权与模型是否存在。
 *
 * 不落库、不写录音，也不缓存结果。
 */

const TEST_TIMEOUT_MS = 20_000;
/** 0.5 秒 16 kHz 单声道 16bit 静音的 WAV 字节数：44 字节头 + 8000 样本 × 2。 */
const SILENT_WAV_SAMPLES = 8_000;

function silentWav(): Buffer {
  const dataBytes = SILENT_WAV_SAMPLES * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // fmt 块长度
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // 单声道
  header.writeUInt32LE(16_000, 24); // 采样率
  header.writeUInt32LE(16_000 * 2, 28); // 字节率
  header.writeUInt16LE(2, 32); // 块对齐
  header.writeUInt16LE(16, 34); // 位深
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, Buffer.alloc(dataBytes)]);
}

/**
 * 把供应商错误翻译成用户能执行的下一步。
 * 顺序有意义：网络/超时/限流按类型判断；`invalid_response`（响应体不是 JSON）
 * 必须早于 404 判断，否则会被误报成「地址写错」。
 */
export function classifyFailure(
  error: LlmProviderError | AsrProviderError,
): TestConnectionResultDto['reason'] {
  if (error.kind === 'timeout') {
    return 'timeout';
  }
  if (error.kind === 'rate_limited') {
    return 'rate_limited';
  }
  if (error.kind === 'network') {
    return 'network';
  }
  if (error.kind === 'invalid_response') {
    return 'response';
  }

  const reason = error.reason?.toLowerCase() ?? '';
  if (error.status === 401 || error.status === 403) {
    return 'auth';
  }
  // 供应商对「模型不存在」的措辞差异很大，统一按原因文本判断。
  if (/(model|模型).{0,40}(not found|not exist|does not exist|doesn't exist|不存在|no such|unknown|invalid)/u.test(reason)) {
    return 'model';
  }
  if (error.status === 404) {
    return 'endpoint';
  }
  if (error.status === 402) {
    return 'auth';
  }
  return 'response';
}

function failureResult(
  kind: ProviderKind,
  reason: TestConnectionResultDto['reason'],
  latencyMs: number | null,
): TestConnectionResultDto {
  const label = PROVIDER_KIND_LABELS[kind];
  const messages: Record<NonNullable<TestConnectionResultDto['reason']>, string> = {
    auth: '密钥无效或没有该模型的权限，请到供应商控制台确认密钥与余额',
    model: '密钥可用，但找不到这个模型名，请对照供应商的模型列表核对',
    endpoint: '接口地址不正确：找不到该接口，请确认地址形如 https://…/v1',
    rate_limited: '请求过于频繁或额度不足，稍后重试或检查账户额度',
    network: '无法连接该地址，请检查网络、代理与地址是否写错',
    timeout: '请求超时，请稍后重试；若持续超时请检查地址与网络',
    response: `${label}服务已连通，但返回内容不符合预期，请确认该模型支持所需能力`,
  };
  return {
    kind,
    status: 'failed',
    message: messages[reason ?? 'response'],
    reason,
    latencyMs,
    model: null,
  };
}

/** 演示模式不发起任何请求，直接返回「无需测试」。 */
function notConfigured(kind: ProviderKind, model: string): TestConnectionResultDto {
  return {
    kind,
    status: 'not_configured',
    message: '当前使用的是演示模式，不调用真实服务，无需测试',
    reason: null,
    latencyMs: null,
    model: model || null,
  };
}

async function testLlm(provider: LlmProvider, model: string): Promise<TestConnectionResultDto> {
  if (provider.name === 'mock') {
    return notConfigured('llm', model);
  }
  const startedAt = Date.now();
  try {
    const payload = await provider.completeJson({
      systemPrompt:
        '你是学习内容整理服务。只需返回一个 JSON 对象，字段为 knowledgePoints、todos、flashcards 三个数组，数组元素可各留一条。',
      userPrompt:
        '请按系统要求返回 JSON。示例内容：线性表的链表实现。这是连接测试请求，内容无需准确。',
    });
    const latencyMs = Date.now() - startedAt;
    try {
      const result = parseExtractionResult(payload);
      const count =
        result.knowledgePoints.length + result.todos.length + result.flashcards.length;
      return {
        kind: 'llm',
        status: 'ok',
        message: `连接成功，模型返回了合法的结构化内容（${count} 条）`,
        reason: null,
        latencyMs,
        model,
      };
    } catch {
      return {
        kind: 'llm',
        status: 'failed',
        message:
          '连接成功，但模型没有按约定返回 JSON 结构；请换成支持 JSON 输出的模型（如 deepseek-chat、DeepSeek-V4-Flash）',
        reason: 'response',
        latencyMs,
        model,
      };
    }
  } catch (error) {
    // 请求成功但模型没吐 JSON 时，provider 抛 invalid_response：
    // 这已经不是「服务不通」，而是「模型不合规」，单独给一条可执行的建议。
    if (error instanceof LlmProviderError && error.kind === 'invalid_response') {
      return {
        kind: 'llm',
        status: 'failed',
        message:
          '连接成功，但模型没有按约定返回 JSON 结构；请换成支持 JSON 输出的模型（如 deepseek-chat、DeepSeek-V4-Flash）',
        reason: 'response',
        latencyMs: Date.now() - startedAt,
        model,
      };
    }
    if (error instanceof LlmProviderError) {
      return failureResult('llm', classifyFailure(error), Date.now() - startedAt);
    }
    logger.warn('llm_connection_test_failed', { error: toLogError(error) });
    return failureResult('llm', 'response', Date.now() - startedAt);
  }
}

async function testAsr(provider: AsrProvider, model: string): Promise<TestConnectionResultDto> {
  if (provider.name === 'mock') {
    return notConfigured('asr', model);
  }
  const startedAt = Date.now();
  const tempFile = path.join(os.tmpdir(), `learnflow-asr-probe-${process.pid}.wav`);
  try {
    await writeFile(tempFile, silentWav());
    const transcription = await provider.transcribe({
      filePath: tempFile,
      filename: 'probe.wav',
      mimeType: 'audio/wav',
      language: 'zh',
    });
    const latencyMs = Date.now() - startedAt;
    // 转写服务要求分段文本非空，真实模型对静音多返回空文本，因此这里按同一契约判定。
    return {
      kind: 'asr',
      status: 'ok',
      message: `连接成功，语音接口返回了 ${transcription.segments.length} 段转写`,
      reason: null,
      latencyMs,
      model,
    };
  } catch (error) {
    if (error instanceof AsrProviderError) {
      return failureResult('asr', classifyFailure(error), Date.now() - startedAt);
    }
    logger.warn('asr_connection_test_failed', { error: toLogError(error) });
    return failureResult('asr', 'response', Date.now() - startedAt);
  } finally {
    await rm(tempFile, { force: true }).catch(() => undefined);
  }
}

export interface ConnectionTestDeps {
  llmProvider?: LlmProvider;
  asrProvider?: AsrProvider;
  fetchImpl?: typeof fetch;
}

/**
 * 用「待保存的配置」测一次，不影响当前生效配置。
 * 测试超时用独立的上限：正式的 600s ASR 超时会让界面转圈太久。
 */
export async function runConnectionTest(
  kind: ProviderKind,
  settings: StoredProviderSettings,
  deps: ConnectionTestDeps = {},
): Promise<TestConnectionResultDto> {
  const timeoutMs = Math.min(kind === 'llm' ? env.llmTimeoutMs : env.asrTimeoutMs, TEST_TIMEOUT_MS);

  const fetchOption = deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {};
  const base = {
    provider: 'openai-compatible' as const,
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    timeoutMs,
    ...fetchOption,
  };

  logger.info('connection_test_started', { kind });
  const result =
    kind === 'llm'
      ? await testLlm(deps.llmProvider ?? createLlmProvider(base), settings.model)
      : await testAsr(deps.asrProvider ?? createAsrProvider(base), settings.model);
  logger.info('connection_test_finished', {
    kind,
    status: result.status,
    reason: result.reason,
    latencyMs: result.latencyMs,
  });
  return result;
}
