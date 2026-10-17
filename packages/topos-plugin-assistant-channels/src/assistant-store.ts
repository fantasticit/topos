/** 助理档案及其向消息通道连接的路由投影，完整所有权属于本插件。 */
import { randomUUID } from 'node:crypto';
import { userDataDocKey } from '@topos/plugin-node-api';
import type {
  Connection,
  ConnectorDocumentStore,
  ConnectorState,
  ConnectorStore,
} from './types.js';

export interface AssistantProfile {
  id: string;
  name: string;
  revision: number;
  workspaceId: string;
  modelProfileId?: string;
  sandboxMode: 'read-only' | 'workspace-write';
  enabled: boolean;
  sessionId: string;
}
interface AssistantDocument {
  version: 1;
  activeId?: string;
  assistants: AssistantProfile[];
}
const queues = new WeakMap<ConnectorDocumentStore, Promise<unknown>>();
export const legacyAssistantId = (connectionId: string): string => `channel-${connectionId}`;

export function assistantStore(docs: ConnectorDocumentStore, userId: string) {
  const key = userDataDocKey(userId, 'assistants', 'state.json');
  const read = async (): Promise<AssistantDocument> => {
    const raw = await docs.read(key);
    if (raw === null) {
      return { version: 1, assistants: [] };
    }
    const value = JSON.parse(raw) as AssistantDocument;
    if (
      value?.version !== 1 ||
      !Array.isArray(value.assistants) ||
      !value.assistants.every(validProfile) ||
      new Set(value.assistants.map((one) => one.id)).size !== value.assistants.length
    ) {
      throw new Error('助理配置无法读取，请检查本地数据。');
    }
    return value;
  };
  const update = <T>(change: (doc: AssistantDocument) => T): Promise<T> => {
    const next = (queues.get(docs) ?? Promise.resolve()).then(async () => {
      const document = await read();
      const result = change(document);
      await docs.write(key, JSON.stringify(document));
      return result;
    });
    queues.set(
      docs,
      next.catch(() => undefined),
    );
    return next;
  };
  return {
    list: async () => (await read()).assistants,
    active: async () => (await read()).activeId,
    select: (id: string) =>
      update((doc) => {
        doc.activeId = id;
      }),
    migrate: async (connections: readonly Connection[]) => {
      const current = await read();
      const separated = separateChannels(connections, current.assistants);
      if (separated.every(({ id }) => current.assistants.some((one) => one.id === id))) {
        return current.assistants;
      }
      return update((doc) => {
        for (const { connection, id } of separated) {
          if (doc.assistants.some((one) => one.id === id)) {
            continue;
          }
          const original = doc.assistants.find((one) => one.id === connection.assistantId);
          if (connection.assistantId !== undefined && original === undefined) {
            throw new Error('远程通道引用的助理不存在，请重新选择助理。');
          }
          doc.assistants.push({
            id,
            name: connection.name,
            revision: 1,
            workspaceId: original?.workspaceId ?? connection.workspaceId,
            sandboxMode: original?.sandboxMode ?? connection.sandboxMode,
            enabled: original?.enabled ?? true,
            sessionId: `assistant-${randomUUID()}`,
            ...((original?.modelProfileId ?? connection.modelProfileId) === undefined
              ? {}
              : { modelProfileId: original?.modelProfileId ?? connection.modelProfileId }),
          });
        }
        return doc.assistants;
      });
    },
    save: (draft: Omit<AssistantProfile, 'revision' | 'sessionId'>, revision?: number) =>
      update((doc) => {
        const existing = doc.assistants.find((one) => one.id === draft.id);
        if (existing?.revision !== revision) {
          throw new Error('助理配置已改变，请刷新后重试。');
        }
        const profile = {
          ...draft,
          revision: (existing?.revision ?? 0) + 1,
          sessionId:
            existing?.workspaceId === draft.workspaceId
              ? existing.sessionId
              : `assistant-${randomUUID()}`,
        };
        doc.assistants = [...doc.assistants.filter((one) => one.id !== draft.id), profile];
        return profile;
      }),
    remove: (id: string, revision: number) =>
      update((doc) => {
        if (doc.assistants.find((one) => one.id === id)?.revision !== revision) {
          throw new Error('助理配置已改变，请刷新后重试。');
        }
        doc.assistants = doc.assistants.filter((one) => one.id !== id);
      }),
  };
}

/** 兼容字段是助理默认值的物化副本；平台身份、游标和投递账本原样保留。 */
export function assistantRoutingStore(
  base: ConnectorStore,
  profiles: ReturnType<typeof assistantStore>,
): ConnectorStore {
  const project = (
    state: ConnectorState,
    assistants: readonly AssistantProfile[],
  ): ConnectorState => ({
    ...state,
    connections: state.connections.map((connection) => {
      const own = legacyAssistantId(connection.id);
      const assistantId = assistants.some((one) => one.id === own)
        ? own
        : (connection.assistantId ?? own);
      const profile = assistants.find((one) => one.id === assistantId);
      if (profile === undefined) {
        return connection;
      }
      const rest = { ...connection };
      delete rest.modelProfileId;
      return {
        ...rest,
        assistantId,
        suspended: !profile.enabled,
        targetSessionId: profile.sessionId,
        workspaceId: profile.workspaceId,
        sandboxMode: profile.sandboxMode,
        ...(profile.modelProfileId === undefined ? {} : { modelProfileId: profile.modelProfileId }),
      };
    }),
  });
  return {
    ...base,
    read: async () => {
      const state = await base.read();
      return project(state, await profiles.migrate(state.connections));
    },
    update: async (change) => {
      return base.update(async (state) => {
        const assistants = await profiles.migrate(state.connections);
        const next = project(state, assistants);
        state.connections = next.connections;
        const result = await change(state);
        state.connections = project(state, await profiles.migrate(state.connections)).connections;
        return result;
      });
    },
  };
}

function validProfile(value: unknown): value is AssistantProfile {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  const profile = value as AssistantProfile;
  const identifiers = [profile.id, profile.name, profile.workspaceId, profile.sessionId];
  if (!identifiers.every((one) => typeof one === 'string' && one.trim().length > 0)) {
    return false;
  }
  return (
    Number.isSafeInteger(profile.revision) &&
    profile.revision > 0 &&
    ['read-only', 'workspace-write'].includes(profile.sandboxMode) &&
    typeof profile.enabled === 'boolean' &&
    profile.sessionId.startsWith('assistant-') &&
    (profile.modelProfileId === undefined || typeof profile.modelProfileId === 'string')
  );
}

/** 旧版允许多个通道指向一份配置；后续通道各自保留固定对话。 */
function separateChannels(
  connections: readonly Connection[],
  profiles: readonly AssistantProfile[],
) {
  const seen = new Set<string>();
  return connections.map((connection) => {
    const original = connection.assistantId ?? legacyAssistantId(connection.id);
    const own = legacyAssistantId(connection.id);
    const id = seen.has(original) || profiles.some((one) => one.id === own) ? own : original;
    seen.add(original);
    return { connection, id };
  });
}
