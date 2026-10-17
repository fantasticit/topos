import { userDataDocKey } from '@topos/plugin-node-api';
import type { ConnectorState, ConnectorStore, Credential } from './types.js';

interface Documents {
  read(key: string): Promise<string | null>;
  write(key: string, text: string): Promise<void>;
}
const queues = new WeakMap<Documents, Promise<unknown>>();

export function emptyState(): ConnectorState {
  return { version: 1, connections: [], bindings: [], inbox: [], deliveries: [], cursors: {} };
}

export function createConnectorStore(docs: Documents, userId: string): ConnectorStore {
  if (!/^[a-zA-Z0-9_-]+$/.test(userId)) {
    throw new Error('用户标识无效。');
  }
  const key = userDataDocKey(userId, 'connectors', 'state.json');
  const exclusive = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = (queues.get(docs) ?? Promise.resolve()).then(operation);
    queues.set(
      docs,
      next.catch(() => undefined),
    );
    return next;
  };
  const read = async (): Promise<ConnectorState> => {
    const raw = await docs.read(key);
    if (raw === null) {
      return emptyState();
    }
    const value = JSON.parse(raw) as ConnectorState;
    if (value.version !== 1 || !Array.isArray(value.connections) || !Array.isArray(value.inbox)) {
      throw new Error('连接器记录格式无法识别。请恢复备份后重试。');
    }
    return value;
  };
  const secrets = async (): Promise<Record<string, Credential>> =>
    JSON.parse((await docs.read('secrets.json')) ?? '{}') as Record<string, Credential>;
  return {
    read,
    update: (change) =>
      exclusive(async () => {
        const state = await read();
        const result = await change(state);
        await docs.write(key, JSON.stringify(state));
        return result;
      }),
    readSecret: async (id) => (await secrets())[`connectors:${userId}:${id}`],
    writeSecret: (id, value) =>
      exclusive(async () => {
        const current = await secrets();
        const name = `connectors:${userId}:${id}`;
        if (value === undefined) {
          delete current[name];
        } else {
          current[name] = value;
        }
        await docs.write('secrets.json', JSON.stringify(current));
      }),
  };
}
