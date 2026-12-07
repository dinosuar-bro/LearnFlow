import { describe, expect, it } from 'vitest';
import { createTaskQueue } from '../task-queue.service.js';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('createTaskQueue', () => {
  it('按入队顺序串行执行，同一 taskId 只跑一次', async () => {
    const started: string[] = [];
    const gates: Array<() => void> = [];
    let active = 0;
    let maxActive = 0;

    const queue = createTaskQueue({
      concurrency: 1,
      run: async (taskId) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        started.push(taskId);
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
        active -= 1;
      },
    });

    expect(queue.enqueue('a')).toBe(true);
    expect(queue.enqueue('a')).toBe(false);
    expect(queue.enqueue('b')).toBe(true);
    expect(queue.getStats()).toEqual({ pending: 1, running: 1 });

    await flush();
    expect(started).toEqual(['a']);

    gates.shift()?.();
    await flush();
    expect(started).toEqual(['a', 'b']);

    gates.shift()?.();
    await queue.waitForIdle();
    expect(maxActive).toBe(1);
    expect(queue.getStats()).toEqual({ pending: 0, running: 0 });
  });

  it('任务异常被捕获，不阻塞后续任务', async () => {
    const ran: string[] = [];
    const errors: Array<{ taskId: string; error: unknown }> = [];

    const queue = createTaskQueue({
      run: async (taskId) => {
        ran.push(taskId);
        if (taskId === 'bad') {
          throw new Error('任务炸了');
        }
      },
      onTaskError: (taskId, error) => {
        errors.push({ taskId, error });
      },
    });

    queue.enqueue('bad');
    queue.enqueue('good');
    await queue.waitForIdle();

    expect(ran).toEqual(['bad', 'good']);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.taskId).toBe('bad');
    expect(queue.getStats()).toEqual({ pending: 0, running: 0 });
  });

  it('空队列 waitForIdle 立即返回，多个等待者都能被唤醒', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queue = createTaskQueue({
      run: async () => {
        await gate;
      },
    });

    await expect(queue.waitForIdle()).resolves.toBeUndefined();

    queue.enqueue('a');
    const first = queue.waitForIdle();
    const second = queue.waitForIdle();
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
  });
});