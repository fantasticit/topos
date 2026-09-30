import { randomUUID } from 'node:crypto';
import type { InboundMessage } from '@topos/plugin-assistant-channels';

export interface ChannelDocuments {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}
interface QueueState {
  version: 1;
  messages: InboundMessage[];
  batch?: { cursor: string; messages: InboundMessage[] };
}

const locks = new WeakMap<ChannelDocuments, Map<string, Promise<unknown>>>();

/** 飞书平台 ACK 前落盘；引擎推进游标后才移除已交付批次。 */
export function feishuQueue(docs: ChannelDocuments, key: string) {
  const tails = locks.get(docs) ?? new Map<string, Promise<unknown>>();
  locks.set(docs, tails);
  const update = <T>(change: (state: QueueState) => T): Promise<T> => {
    const next = (tails.get(key) ?? Promise.resolve()).then(async () => {
      const raw = await docs.read(key);
      const state: QueueState = raw === null ? { version: 1, messages: [] } : JSON.parse(raw);
      if (state.version !== 1 || !Array.isArray(state.messages)) {
        throw new Error('飞书接收记录无法读取，请检查本地数据。');
      }
      const before = JSON.stringify(state);
      const result = change(state);
      const after = JSON.stringify(state);
      if (before !== after) {
        await docs.write(key, after);
      }
      return result;
    });
    tails.set(
      key,
      next.catch(() => undefined),
    );
    return next;
  };
  return {
    push: (message: InboundMessage) =>
      update((state) => {
        if (
          [...state.messages, ...(state.batch?.messages ?? [])].some((one) => one.id === message.id)
        ) {
          return;
        }
        if (state.messages.length >= 100) {
          throw new Error('飞书接收队列已满，请稍后重试。');
        }
        state.messages.push(message);
      }),
    read: (cursor: string) =>
      update((state) => {
        if (state.batch?.cursor === cursor) {
          delete state.batch;
        }
        if (state.batch === undefined && state.messages.length > 0) {
          state.batch = { cursor: randomUUID(), messages: state.messages.splice(0) };
        }
        return state.batch ?? { cursor, messages: [] };
      }),
  };
}
