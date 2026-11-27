import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
/** 在发出停止请求前订阅权威终态；停止回执不代表运行已经结束。 */
export async function stopForHistory(
  bridge: HostBridge,
  sessionId: string,
  signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  let unsubscribe: () => void = () => undefined;
  let abort: () => void = () => undefined;
  const settled = new Promise<void>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    unsubscribe = bridge.subscribe((event) => {
      if (
        event.type === 'status' &&
        event.sessionId === sessionId &&
        ['idle', 'error'].includes(event.phase)
      ) {
        resolve();
      }
    });
  });
  try {
    await Promise.race([
      Promise.all([bridge.call('session.interrupt', { sessionId }), settled]),
      bridge.closed.then(() => {
        throw new Error('CONNECTION_CLOSED');
      }),
    ]);
  } finally {
    unsubscribe();
    signal.removeEventListener('abort', abort);
  }
}
