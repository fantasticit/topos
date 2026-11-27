import type { InboundMessage } from './inbox.js';
import type { ConnectorDocumentStore } from './types.js';
interface State {
  serial: number;
  seen: string[];
  items: { sequence: number; message: InboundMessage }[];
}

/** 实时提供方在确认远端事件前写入本机队列，聚合游标提交后才移除。 */
export function createDurableInbox(docs: ConnectorDocumentStore, key: string) {
  let queue: Promise<unknown> = Promise.resolve();
  let stopped = false;
  const waiters = new Set<() => void>();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const pending = queue.then(work, work);
    queue = pending.catch(() => undefined);
    return pending;
  };
  const read = async (): Promise<State> => {
    const raw = await docs.read(key);
    return raw === null ? { serial: 0, seen: [], items: [] } : (JSON.parse(raw) as State);
  };
  const wake = () => {
    for (const done of waiters) {
      done();
    }
    waiters.clear();
  };
  const take = (cursor: string) =>
    serial(async () => {
      const state = await read();
      const sequence = cursor === '' ? 0 : Number(cursor);
      if (!Number.isSafeInteger(sequence) || sequence < 0) {
        throw new Error('CONNECTOR_CURSOR_INVALID');
      }
      const items = state.items.filter((item) => item.sequence > sequence);
      if (items.length !== state.items.length) {
        state.items = items;
        await docs.write(key, JSON.stringify(state));
      }
      return {
        messages: items.map((item) => item.message),
        cursor: String(items.at(-1)?.sequence ?? sequence),
      };
    });
  return {
    push(message: InboundMessage) {
      return serial(async () => {
        if (stopped) {
          throw new Error('CONNECTOR_CLOSED');
        }
        const state = await read();
        if (state.seen.includes(message.id)) {
          return;
        }
        if (state.items.length >= 1000 || message.text.length > 32_768) {
          throw new Error('CONNECTOR_INBOX_FULL');
        }
        state.items.push({ sequence: ++state.serial, message });
        state.seen.push(message.id);
        state.seen = state.seen.slice(-2000);
        await docs.write(key, JSON.stringify(state));
        wake();
      });
    },
    async receive(cursor: string, signal: AbortSignal) {
      for (;;) {
        signal.throwIfAborted();
        if (stopped) {
          throw new Error('CONNECTOR_CLOSED');
        }
        let done!: () => void;
        const changed = new Promise<void>((resolve) => {
          done = resolve;
          waiters.add(done);
        });
        let result;
        try {
          result = await take(cursor);
          signal.throwIfAborted();
          if (stopped) {
            throw new Error('CONNECTOR_CLOSED');
          }
        } catch (error) {
          waiters.delete(done);
          throw error;
        }
        if (result.messages.length) {
          waiters.delete(done);
          return result;
        }
        const abort = () => done();
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) {
          done();
        }
        try {
          await changed;
        } finally {
          waiters.delete(done);
          signal.removeEventListener('abort', abort);
        }
      }
    },
    close() {
      stopped = true;
      wake();
    },
  };
}
