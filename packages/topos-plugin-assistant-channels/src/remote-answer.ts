import type { ConnectorStore } from './types.js';

/** 新任务复用已持久化的收件项，由正常任务队列执行。 */
export async function settleAnswer(
  store: ConnectorStore,
  id: string,
  failed: boolean,
  outcome: void | 'task',
): Promise<void> {
  await store.update((state) => {
    const current = state.inbox.find((one) => one.id === id);
    if (current === undefined) {
      return;
    }
    current.state = failed ? 'failed' : 'completed';
    if (!failed && outcome === 'task') {
      current.state = 'pending';
      current.purpose = 'task';
      delete current.answerRequestId;
    }
  });
}
