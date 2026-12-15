export interface TaskQueueStats {
  pending: number;
  running: number;
}

export interface TaskQueueOptions {
  /** 单个任务的执行体；异常由队列捕获，不会中断后续任务。 */
  run: (taskId: string) => Promise<void>;
  /** 默认 1：SQLite 单写，转写任务串行执行。 */
  concurrency?: number;
  onTaskError?: (taskId: string, error: unknown) => void;
}

export interface TaskQueue {
  /** 同一 taskId 在排队或执行中时返回 false，保证一条录音只有一个任务。 */
  enqueue(taskId: string): boolean;
  waitForIdle(): Promise<void>;
  getStats(): TaskQueueStats;
}

/**
 * 进程内串行任务队列（MVP 单实例）。
 *
 * 不持久化队列：进程重启时未完成的任务由 recovery 逻辑标记失败并可重试，
 * 不在这里引入 Redis/数据库队列。
 */
export function createTaskQueue(options: TaskQueueOptions): TaskQueue {
  const concurrency = Math.max(1, options.concurrency ?? 1);
  const pending: string[] = [];
  const known = new Set<string>();
  let running = 0;
  let idleWaiters: Array<() => void> = [];

  function resolveIdleWaiters(): void {
    if (running > 0 || pending.length > 0) {
      return;
    }
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }

  function pump(): void {
    while (running < concurrency && pending.length > 0) {
      const taskId = pending.shift();
      if (taskId === undefined) {
        break;
      }

      running += 1;
      void Promise.resolve()
        .then(() => options.run(taskId))
        .catch((error: unknown) => {
          options.onTaskError?.(taskId, error);
        })
        .finally(() => {
          running -= 1;
          known.delete(taskId);
          pump();
          resolveIdleWaiters();
        });
    }
  }

  return {
    enqueue(taskId: string): boolean {
      if (known.has(taskId)) {
        return false;
      }
      known.add(taskId);
      pending.push(taskId);
      pump();
      return true;
    },

    waitForIdle(): Promise<void> {
      if (running === 0 && pending.length === 0) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
      });
    },

    getStats(): TaskQueueStats {
      return { pending: pending.length, running };
    },
  };
}