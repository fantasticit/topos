import type { SummaryPort } from './model/summary-port.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import type { AssistantListing, AssistantProfile } from './model/assistant-types.js';
import type { ConnectorPort } from './model/connector-port.js';
import type {
  AuthState,
  Connection,
  ConnectorDraft,
  ConnectorListing,
} from './model/connector-types.js';

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function connectorListingOf(value: unknown): ConnectorListing {
  const row = recordOf(value);
  if (
    row === null ||
    !Array.isArray(row.catalog) ||
    !Array.isArray(row.connections) ||
    !Array.isArray(row.bindings) ||
    !Array.isArray(row.deliveries) ||
    !Array.isArray(row.workspaces)
  ) {
    throw new Error('消息通道数据格式无效。请更新后台服务后重试。');
  }
  return row as unknown as ConnectorListing;
}

function assistantListingOf(value: unknown): AssistantListing {
  const row = recordOf(value);
  if (row === null || !Array.isArray(row.assistants) || !Array.isArray(row.workspaces)) {
    throw new Error('消息助理数据格式无效。请更新后台服务后重试。');
  }
  return row as unknown as AssistantListing;
}

function profileOf(value: unknown): AssistantProfile {
  const row = recordOf(value);
  if (
    row === null ||
    typeof row.id !== 'string' ||
    typeof row.workspaceId !== 'string' ||
    typeof row.sessionId !== 'string'
  ) {
    throw new Error('消息助理档案格式无效。请刷新后重试。');
  }
  return row as unknown as AssistantProfile;
}

export function assistantChannelSurfacePort(client: PluginSurfaceClient): ConnectorPort {
  const control = (method: string, params: Readonly<Record<string, unknown>> = {}) =>
    client.callControl(method, params);
  const port: ConnectorPort = {
    summaries: {
      load: async () => {
        const row = recordOf(await control('connector.summary.list'));
        if (row === null || !Array.isArray(row.policies) || typeof row.available !== 'boolean') {
          throw new Error('通知设置无法读取，请更新服务后重试。');
        }
        return row as unknown as Awaited<ReturnType<SummaryPort['load']>>;
      },
      save: (draft) => control('connector.summary.save', { ...draft }),
      remove: (id, expectedRevision) =>
        control('connector.summary.remove', { id, expectedRevision }),
    },
    assistants: {
      local: async (workspaceId) => profileOf(await control('assistant.local', { workspaceId })),
      load: async () => assistantListingOf(await control('assistant.list')),
      save: async (draft) => profileOf(await control('assistant.save', draft)),
      remove: (id, revision) => control('assistant.remove', { id, revision }),
      open: async (id) => profileOf(await control('assistant.open', { id })),
    },
    load: async () => connectorListingOf(await control('connector.list')),
    begin: async (provider, credential, connectionId): Promise<AuthState> =>
      (await control('connector.auth.begin', {
        provider,
        credential,
        ...(connectionId === undefined ? {} : { connectionId }),
      })) as AuthState,
    poll: async (id, code): Promise<AuthState> =>
      (await control('connector.auth.status', {
        id,
        ...(code === undefined || code === '' ? {} : { code }),
      })) as AuthState,
    cancel: (id) => control('connector.auth.cancel', { id }),
    configure: (id: string, draft: ConnectorDraft, revision?: number) =>
      control('connector.configure', {
        id,
        draft,
        ...(revision === undefined ? {} : { revision }),
      }),
    update: (connection: Connection, receive: boolean, send: boolean) =>
      control('connector.update', {
        id: connection.id,
        revision: connection.revision,
        receive,
        send,
      }),
    remove: (connection: Connection) =>
      control('connector.remove', { id: connection.id, revision: connection.revision }),
    testSend: (bindingId, id) => control('connector.test-send', { id, bindingId }),
    retry: (id, confirmed = false) => control('connector.retry', { id, confirmed }),
  };
  return Object.freeze(port);
}

export interface AssistantChannelSurfaceContext {
  readonly models: readonly { readonly id: string; readonly displayName: string }[];
  readonly scheme: 'light' | 'dark';
  readonly targets: Readonly<Record<string, string>>;
}

function modelsOf(value: unknown): AssistantChannelSurfaceContext['models'] {
  const row = recordOf(value);
  return Array.isArray(row?.items)
    ? row.items.flatMap((item) => {
        const model = recordOf(item);
        return model !== null &&
          typeof model.id === 'string' &&
          typeof model.displayName === 'string'
          ? [{ id: model.id, displayName: model.displayName }]
          : [];
      })
    : [];
}

function targetsOf(value: unknown): Readonly<Record<string, string>> {
  const targets = recordOf(recordOf(value)?.targets);
  return targets !== null && Object.values(targets).every((handle) => typeof handle === 'string')
    ? (targets as Readonly<Record<string, string>>)
    : {};
}

function schemeOf(value: unknown): AssistantChannelSurfaceContext['scheme'] {
  return recordOf(value)?.scheme === 'dark' ? 'dark' : 'light';
}

export async function loadAssistantChannelSurfaceContext(
  client: PluginSurfaceClient,
): Promise<AssistantChannelSurfaceContext> {
  const [models, targets, appearance] = await Promise.all([
    client.call('catalog.read', { kind: 'models' }),
    client.call('navigation.targets'),
    client.call('appearance.tokens'),
  ]);
  return { models: modelsOf(models), scheme: schemeOf(appearance), targets: targetsOf(targets) };
}
