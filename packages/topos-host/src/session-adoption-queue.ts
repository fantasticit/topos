/** 同一会话的接管初始化串行执行；不同会话互不阻塞。 */
export function createSessionAdopter(
  operation: (sessionId: string, force: boolean) => Promise<void>,
) {
  const tails = new Map<string, Promise<void>>();
  return async (sessionId: string, force = false): Promise<void> => {
    const previous = tails.get(sessionId) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(() => operation(sessionId, force));
    tails.set(sessionId, current);
    try {
      await current;
    } finally {
      if (tails.get(sessionId) === current) {
        tails.delete(sessionId);
      }
    }
  };
}
