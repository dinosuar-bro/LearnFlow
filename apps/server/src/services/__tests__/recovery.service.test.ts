import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AsrProvider, AsrTranscription } from '../../providers/asr/index.js';
import type { ApiTestContext } from '../../__tests__/support/api-test-context.js';
import { createApiTestContext } from '../../__tests__/support/api-test-context.js';
import { recoverInterruptedRecordings } from '../recovery.service.js';

const AUDIO_BYTES = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(32, 0x11)]);

const FIXTURE: AsrTranscription = {
  text: '恢复后重新转写',
  language: 'zh-CN',
  segments: [{ startMs: 0, endMs: 1_000, text: '恢复后重新转写', confidence: 0.9 }],
};

let context: ApiTestContext;

const provider: AsrProvider = {
  name: 'fake',
  model: 'fake-v1',
  transcribe: async () => FIXTURE,
};

async function createRecording(
  id: string,
  status: 'uploaded' | 'transcribing' | 'structuring' | 'ready',
  retryCount = 0,
): Promise<void> {
  await mkdir(join(context.uploadDir, 'recordings', id), { recursive: true });
  await writeFile(join(context.uploadDir, 'recordings', id, 'original.mp3'), AUDIO_BYTES);
  await context.db.recording.create({
    data: {
      id,
      title: `恢复测试 ${id}`,
      originalFilename: 'lecture.mp3',
      filePath: `recordings/${id}/original.mp3`,
      fileSizeBytes: AUDIO_BYTES.length,
      mimeType: 'audio/mpeg',
      durationMs: 0,
      language: 'zh-CN',
      status,
      retryCount,
    },
  });
}

beforeAll(async () => {
  context = await createApiTestContext({ asrProvider: provider });
}, 120_000);

afterAll(async () => {
  await context?.close();
});

beforeEach(async () => {
  await context.waitForIdle();
  await context.db.recording.deleteMany();
  await rm(join(context.uploadDir, 'recordings'), { recursive: true, force: true });
});

describe('recoverInterruptedRecordings', () => {
  it('把处理中的录音标记为 INTERRUPTED，保留 retryCount，其他状态不受影响', async () => {
    await createRecording('recover-transcribing', 'transcribing', 2);
    await createRecording('recover-structuring', 'structuring', 1);
    await createRecording('recover-uploaded', 'uploaded');
    await createRecording('recover-ready', 'ready');

    const result = await recoverInterruptedRecordings(context.db);
    expect(result).toEqual({ transcribing: 1, structuring: 1, queued: 0, total: 2 });

    const transcribing = await context.db.recording.findUniqueOrThrow({
      where: { id: 'recover-transcribing' },
    });
    expect(transcribing).toMatchObject({
      status: 'failed',
      failedStage: 'transcribing',
      errorCode: 'INTERRUPTED',
      retryCount: 2,
    });
    expect(transcribing.errorMessage).toContain('服务重启');

    const structuring = await context.db.recording.findUniqueOrThrow({
      where: { id: 'recover-structuring' },
    });
    expect(structuring).toMatchObject({
      status: 'failed',
      failedStage: 'structuring',
      errorCode: 'INTERRUPTED',
      retryCount: 1,
    });

    const uploaded = await context.db.recording.findUniqueOrThrow({
      where: { id: 'recover-uploaded' },
    });
    expect(uploaded.status).toBe('uploaded');

    const ready = await context.db.recording.findUniqueOrThrow({
      where: { id: 'recover-ready' },
    });
    expect(ready.status).toBe('ready');
  });

  it('重复执行不会再次修改，返回 0', async () => {
    await createRecording('recover-once', 'transcribing', 1);
    await recoverInterruptedRecordings(context.db);

    const second = await recoverInterruptedRecordings(context.db);
    expect(second).toEqual({ transcribing: 0, structuring: 0, queued: 0, total: 0 });
  });

  it('传入 enqueue 时按阶段重新排队，默认不排队', async () => {
    await createRecording('recover-enqueue-transcribing', 'transcribing');
    await createRecording('recover-enqueue-structuring', 'structuring');

    const enqueued: Array<[string, string]> = [];
    const withEnqueue = await recoverInterruptedRecordings(context.db, {
      enqueue: (recordingId, stage) => {
        enqueued.push([recordingId, stage]);
      },
    });

    expect(withEnqueue).toEqual({ transcribing: 1, structuring: 1, queued: 2, total: 2 });
    expect(enqueued).toEqual(
      expect.arrayContaining([
        ['recover-enqueue-transcribing', 'transcribing'],
        ['recover-enqueue-structuring', 'structuring'],
      ]),
    );

    await createRecording('recover-no-enqueue', 'transcribing');
    const withoutEnqueue = await recoverInterruptedRecordings(context.db);
    expect(withoutEnqueue.queued).toBe(0);
  });

  it('并发推进过的录音不会被恢复逻辑覆盖', async () => {
    await createRecording('recover-race', 'transcribing');

    // 模拟读取到「处理中」之后、条件更新之前，另一个流程把它推进为 transcribed。
    const spy = vi
      .spyOn(context.db.recording, 'updateMany')
      .mockImplementationOnce((async () => {
        await context.db.recording.update({
          where: { id: 'recover-race' },
          data: { status: 'transcribed' },
        });
        return { count: 0 };
      }) as never);

    const result = await recoverInterruptedRecordings(context.db);
    spy.mockRestore();
    expect(result.total).toBe(0);

    const recording = await context.db.recording.findUniqueOrThrow({
      where: { id: 'recover-race' },
    });
    expect(recording.status).toBe('transcribed');
    expect(recording.errorCode).toBeNull();
  });

  it('恢复后的转写任务可通过 POST retry 重新执行', async () => {
    await createRecording('recover-retry', 'transcribing', 3);
    await recoverInterruptedRecordings(context.db);

    const retry = await request(context.app)
      .post('/api/v1/recordings/recover-retry/retry')
      .expect(202);
    expect(retry.body.data.status).toBe('transcribing');
    expect(retry.body.data.retryCount).toBe(0);

    await context.waitForIdle();
    const detail = await request(context.app)
      .get('/api/v1/recordings/recover-retry')
      .expect(200);
    expect(detail.body.data.status).toBe('ready');
    expect(await context.db.transcript.count()).toBe(1);
  });
});