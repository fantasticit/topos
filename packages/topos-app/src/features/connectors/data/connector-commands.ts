import {
  type AuthState,
  type Connection,
  type ConnectorDraft,
  type ConnectorListing,
} from '@/features/connectors/model/connector-types.js';
import type { HostBridge } from '../../../platform/host/host-bridge.js';
import { callPluginControl } from '../../../platform/host/plugin-control.js';
import type { ConnectorPort } from '../model/connector-port.js';
import type { AssistantListing, AssistantProfile } from '../model/assistant-types.js';

export function connectorPort(bridge: Pick<HostBridge, 'call'>): ConnectorPort {
  return {
    assistants: {
      local: async (workspaceId) =>
        (await callPluginControl(bridge, 'assistant.local', { workspaceId })) as AssistantProfile,
      load: async () => (await callPluginControl(bridge, 'assistant.list')) as AssistantListing,
      save: async (draft) =>
        (await callPluginControl(bridge, 'assistant.save', draft)) as AssistantProfile,
      remove: (id, revision) => callPluginControl(bridge, 'assistant.remove', { id, revision }),
      open: async (id) =>
        (await callPluginControl(bridge, 'assistant.open', { id })) as AssistantProfile,
    },
    load: async (): Promise<ConnectorListing> => {
      const raw = (await callPluginControl(
        bridge,
        'connector.list',
      )) as Partial<ConnectorListing> | null;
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
      (await callPluginControl(bridge, 'connector.auth.begin', {
        provider,
        credential,
        ...(connectionId === undefined ? {} : { connectionId }),
      })) as AuthState,
    poll: async (id: string, code?: string): Promise<AuthState> =>
      (await callPluginControl(bridge, 'connector.auth.status', {
        id,
        ...(code === undefined || code === '' ? {} : { code }),
      })) as AuthState,
    cancel: (id: string) => callPluginControl(bridge, 'connector.auth.cancel', { id }),
    configure: (id: string, draft: ConnectorDraft, revision?: number) =>
      callPluginControl(bridge, 'connector.configure', {
        id,
        draft,
        ...(revision === undefined ? {} : { revision }),
      }),
    update: (connection: Connection, receive: boolean, send: boolean) =>
      callPluginControl(bridge, 'connector.update', {
        id: connection.id,
        revision: connection.revision,
        receive,
        send,
      }),
    remove: (connection: Connection) =>
      callPluginControl(bridge, 'connector.remove', {
        id: connection.id,
        revision: connection.revision,
      }),
    testSend: (bindingId: string, id: string) =>
      callPluginControl(bridge, 'connector.test-send', { id, bindingId }),
    retry: (id: string, confirmed = false) =>
      callPluginControl(bridge, 'connector.retry', { id, confirmed }),
  };
}
