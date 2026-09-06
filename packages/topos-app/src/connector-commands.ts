import type {
  AuthState,
  Binding,
  Connection,
  ConnectorDefinition,
  Delivery,
} from '@topos/plugin-connectors';
import type { HostBridge } from './host-bridge.js';
export type {
  AuthState,
  Binding,
  Connection,
  ConnectorDefinition,
  Delivery,
} from '@topos/plugin-connectors';
export type ConnectorDraft = Omit<Connection, 'id' | 'provider' | 'revision' | 'health'>;
export interface ConnectorListing {
  catalog: ConnectorDefinition[];
  connections: Connection[];
  bindings: Binding[];
  deliveries: Omit<Delivery, 'parts'>[];
  workspaces: { id: string; name: string }[];
}
export type ConnectorPort = ReturnType<typeof connectorPort>;
export function connectorPort(bridge: Pick<HostBridge, 'call'>) {
  return {
    load: async (): Promise<ConnectorListing> => {
      const raw = (await bridge.call('connector.list')) as Partial<ConnectorListing> | null;
      if (
        raw === null ||
        !Array.isArray(raw.catalog) ||
        !Array.isArray(raw.connections) ||
        !Array.isArray(raw.bindings) ||
        !Array.isArray(raw.deliveries) ||
        !Array.isArray(raw.workspaces)
      ) {
        throw new Error('连接器数据格式无效，请更新桌面服务后重试。');
      }
      return raw as ConnectorListing;
    },
    begin: async (
      provider: string,
      credential: Record<string, string>,
      connectionId?: string,
    ): Promise<AuthState> =>
      (await bridge.call('connector.auth.begin', {
        provider,
        credential,
        ...(connectionId === undefined ? {} : { connectionId }),
      })) as AuthState,
    poll: async (id: string, code?: string): Promise<AuthState> =>
      (await bridge.call('connector.auth.status', {
        id,
        ...(code === undefined || code === '' ? {} : { code }),
      })) as AuthState,
    cancel: (id: string) => bridge.call('connector.auth.cancel', { id }),
    configure: (id: string, draft: ConnectorDraft, revision?: number) =>
      bridge.call('connector.configure', {
        id,
        draft,
        ...(revision === undefined ? {} : { revision }),
      }),
    update: (connection: Connection, receive: boolean, send: boolean) =>
      bridge.call('connector.update', {
        id: connection.id,
        revision: connection.revision,
        receive,
        send,
      }),
    remove: (connection: Connection) =>
      bridge.call('connector.remove', { id: connection.id, revision: connection.revision }),
    testSend: (bindingId: string, id: string) =>
      bridge.call('connector.test-send', { id, bindingId }),
    retry: (id: string, confirmed = false) => bridge.call('connector.retry', { id, confirmed }),
  };
}

/**
 * 这条会话是外部消息带进来的吗。
 *
 * 前缀由 `@topos/plugin-connectors` 的 `connectorSessionId` 构造。界面不依赖那个包，
 * 于是这里是它在本侧唯一的落点——判断散在各处的话，改前缀会漏掉其中几处，
 * 而漏掉的那几处不会报错，只会安静地按普通会话对待。
 */
export function isConnectorSession(sessionId: string): boolean {
  return sessionId.startsWith('connector-');
}
