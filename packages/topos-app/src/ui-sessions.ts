import type { UiSessions } from '@topos/ui-extension';

interface SessionHandle {
  readonly workspaceId: string;
  readonly sessionId: string;
}
interface SessionContext extends SessionHandle {
  readonly phase: string;
}

/** 并发准备合并；异步创建结束后重新校验焦点，旧请求不可抢走用户的新选择。 */
export function createUiSessions(input: {
  current(): SessionContext;
  create(workspaceId: string): Promise<SessionHandle>;
  adopt(session: SessionHandle): void;
}): UiSessions {
  const pending = new Map<string, Promise<SessionHandle>>();
  let generation = 0;
  return {
    async ensure(options = {}) {
      const before = input.current();
      const workspaceId = options.workspaceId ?? before.workspaceId;
      if (!options.fresh && before.sessionId !== '' && workspaceId === before.workspaceId) {
        if (before.phase !== 'idle' && before.phase !== 'error') {
          throw new Error('当前任务尚未结束，无法更改任务配置。请等待任务结束或新建任务后重试。');
        }
        return { workspaceId, sessionId: before.sessionId };
      }
      const key = `${workspaceId}\u0000${before.sessionId}`;
      const existing = options.fresh ? undefined : pending.get(key);
      if (existing !== undefined) {
        return existing;
      }
      const current = ++generation;
      const creating = input
        .create(workspaceId)
        .then((session) => {
          const now = input.current();
          if (
            current !== generation ||
            now.workspaceId !== before.workspaceId ||
            now.sessionId !== before.sessionId
          ) {
            throw new Error('当前任务已切换，本次操作未应用。请在目标任务中重新选择。');
          }
          input.adopt(session);
          return session;
        })
        .finally(() => {
          if (pending.get(key) === creating) {
            pending.delete(key);
          }
        });
      if (!options.fresh) {
        pending.set(key, creating);
      }
      return creating;
    },
  };
}
