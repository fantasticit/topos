import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { randomSurfaceId } from '@topos/plugin-ui-api';
import type { Companion, Conversation, Message, Turn } from '../types.js';

export type SurfaceClient = Pick<PluginSurfaceClient, 'call' | 'callControl' | 'onLocation'>;
export type ConversationPage = Conversation & {
  viewerId: string;
  messages: Message[];
  turns: Turn[];
  hasMore: boolean;
  reactions: { messageId: string; reaction: string }[];
};
export interface Definition {
  id: string;
  name: string;
}
export function createPort(client: SurfaceClient, workspaceId: string) {
  const requests = new Map<string, string>();
  let editing = { dirty: false, composing: false, pendingWrites: 0 };
  const read = <T>(method: string, params: Record<string, unknown> = {}) =>
    client.callControl(method, { ...params, workspaceId }) as Promise<T>;
  return {
    workspaceId,
    location: client,
    editingState: () => editing,
    reportState: (state: { dirty: boolean; composing: boolean; pendingWrites: number }) => {
      editing = state;
      return client.call('surface.report', state);
    },
    read,
    async write<T>(method: string, params: Record<string, unknown>): Promise<T> {
      const key = JSON.stringify([method, params]);
      const requestId = requests.get(key) ?? randomSurfaceId();
      requests.set(key, requestId);
      const result = await read<T>(method, { ...params, requestId });
      requests.delete(key);
      return result;
    },
    openSession: (sessionId: string) =>
      client.call('conversation.open', { workspaceId, sessionId }),
    companions: () => read<Companion[]>('companions.list'),
    conversations: () => read<Conversation[]>('conversations.list'),
    definitions: () => read<{ available: boolean; items: Definition[] }>('companions.definitions'),
    conversation: (id: string, before?: number) =>
      read<ConversationPage>('conversations.get', {
        id,
        ...(before === undefined ? {} : { before }),
      }),
    async models() {
      const result = (await client.call('catalog.read', { kind: 'models' })) as {
        items?: { id: string; name?: string; displayName?: string; available?: boolean }[];
      };
      return (result.items ?? [])
        .filter((one) => one.available !== false)
        .map((one) => ({
          value: one.id,
          label: one.displayName ?? one.name ?? '可用模型',
        }));
    },
  };
}
export type CompanionPort = ReturnType<typeof createPort>;
