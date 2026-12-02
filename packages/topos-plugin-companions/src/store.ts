import { userDataDocKey } from '@topos/plugin-node-api';
import type { CompanionStore, DocumentStore, State } from './types.js';
import { validateState } from './state-validation.js';
import { fail } from './validation.js';

const queues = new WeakMap<DocumentStore, Map<string, Promise<unknown>>>();
function initial(): State {
  return {
    schemaVersion: 1,
    activitySequence: 0,
    companions: [],
    conversations: [],
    messages: [],
    links: [],
    turns: [],
    reactions: [],
    requests: {},
  };
}
function parse(raw: string, workspaceId: string): State {
  const state = JSON.parse(raw) as State;
  if (state?.schemaVersion !== 1) {
    fail('SCHEMA_UNSUPPORTED', '本地数据版本不受支持，请使用兼容版本。');
  }
  const arrays = [
    'companions',
    'conversations',
    'messages',
    'links',
    'turns',
    'reactions',
  ] as const;
  if (!arrays.every((key) => Array.isArray(state[key]))) {
    fail('STATE_CORRUPT', '本地记录无法读取，请保留原数据并检查诊断。');
  }
  if (state.requests === null || typeof state.requests !== 'object') {
    fail('STATE_CORRUPT', '请求记录无法读取，请保留原数据并检查诊断。');
  }
  validateState(state, workspaceId);
  return state;
}
export function companionStore(
  docs: DocumentStore,
  userId: string,
  workspaceId: string,
  guard: () => void = () => undefined,
): CompanionStore {
  // 工作区只作为本插件文档的分区键，不推导平台目录布局。
  const key = userDataDocKey(userId, 'companions', `${encodeURIComponent(workspaceId)}.json`);
  const read = async () => {
    const raw = await docs.read(key);
    return raw === null ? initial() : parse(raw, workspaceId);
  };
  return {
    read,
    update<T>(change: (state: State) => T | Promise<T>): Promise<T> {
      let byKey = queues.get(docs);
      if (byKey === undefined) {
        byKey = new Map();
        queues.set(docs, byKey);
      }
      const next = (byKey.get(key) ?? Promise.resolve()).then(async () => {
        guard();
        const state = await read();
        const result = await change(state);
        guard();
        const serialized = JSON.stringify(state);
        if (serialized.length > 16 * 1024 * 1024) {
          fail('STATE_LIMIT', '本地记录已达到当前容量上限，无法继续写入。请保留现有记录。');
        }
        await docs.write(key, serialized);
        return structuredClone(result);
      });
      byKey.set(
        key,
        next.catch(() => undefined),
      );
      return next;
    },
  };
}
