/**
 * 「暂停并接管」（U30）：用户在实时画面页签上暂停某个会话的浏览器操作。暂停期间该会话新来的浏览器
 * 工具调用在执行前等待，不失败、不丢；「交还给智能体」或会话结束时放行。已在进行的那一次不打断。
 * 进程内、按会话记；会话标识本身不重复。
 */
export function createLivePause() {
  /** 暂停中的会话 → 放行那一刻要叫醒的等待者。 */
  const paused = new Map<string, Set<() => void>>();

  const release = (sessionId: string) => {
    const waiters = paused.get(sessionId);
    paused.delete(sessionId);
    for (const wake of waiters ?? []) {
      wake();
    }
  };

  return {
    pause(sessionId: string): void {
      if (!paused.has(sessionId)) {
        paused.set(sessionId, new Set());
      }
    },
    resume: release,
    endSession: release,
    isPaused(sessionId: string): boolean {
      return paused.has(sessionId);
    },
    /** 没暂停立即返回；暂停中等到放行，或调用被取消（取消由调用方随后按信号结算）。 */
    async wait(sessionId: string, signal?: AbortSignal): Promise<void> {
      const waiters = paused.get(sessionId);
      if (waiters === undefined || signal?.aborted === true) {
        return;
      }
      await new Promise<void>((resolve) => {
        const wake = () => {
          signal?.removeEventListener('abort', wake);
          waiters.delete(wake);
          resolve();
        };
        waiters.add(wake);
        signal?.addEventListener('abort', wake, { once: true });
      });
    },
  };
}

export type LivePause = ReturnType<typeof createLivePause>;

/** 本插件进程内唯一的一份：工具与实时画面的 control 共用。 */
export const livePause = createLivePause();
