import { useEffect, useRef } from 'react';

export interface PollingOptions {
  enabled: boolean;
  onPoll: () => void | Promise<void>;
  /** 状态变化时重置退避，例如 uploaded → transcribing。 */
  resetKey?: unknown;
  initialDelayMs?: number;
  maxDelayMs?: number;
}

/**
 * 处理进度轮询：2s 起、逐次翻倍、封顶 30s；页面隐藏时暂停，回到前台再继续。
 * 用 setTimeout 而不是 setInterval，保证上一次请求结束后才安排下一次。
 */
export function usePolling({
  enabled,
  onPoll,
  resetKey,
  initialDelayMs = 2_000,
  maxDelayMs = 30_000,
}: PollingOptions): void {
  const onPollRef = useRef(onPoll);
  const attemptRef = useRef(0);

  useEffect(() => {
    onPollRef.current = onPoll;
  }, [onPoll]);

  useEffect(() => {
    attemptRef.current = 0;
  }, [resetKey]);

  useEffect(() => {
    if (!enabled) {
      attemptRef.current = 0;
      return;
    }

    let cancelled = false;
    let timer: number | undefined;

    const clearTimer = (): void => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    const schedule = (): void => {
      if (cancelled || document.visibilityState === 'hidden') {
        return;
      }
      const delay = Math.min(initialDelayMs * 2 ** attemptRef.current, maxDelayMs);
      attemptRef.current += 1;
      timer = window.setTimeout(() => {
        timer = undefined;
        void Promise.resolve()
          .then(() => onPollRef.current())
          .catch(() => undefined)
          .finally(() => {
            schedule();
          });
      }, delay);
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') {
        clearTimer();
        return;
      }
      clearTimer();
      schedule();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    schedule();

    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [enabled, initialDelayMs, maxDelayMs, resetKey]);
}