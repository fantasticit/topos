import {
  defineConnection,
  type PluginControlContext,
  type PluginConnectionStatus,
} from '@topos/plugin-node-api';
import type { Connection, ConnectorDefinition, AuthState } from './types.js';

const OWNER = '@topos/plugin-assistant-channels';
async function call<T>(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  if (!context.peers) {
    throw new Error('消息连接管理不可用。');
  }
  return context.peers.call<T>(OWNER, method, params, { signal: context.signal });
}
async function connections(context: PluginControlContext, definition: ConnectorDefinition) {
  const listing = await call<{ connections: Connection[] }>(context, 'connector.list');
  return listing.connections.filter((row) => row.provider === definition.id);
}
function unavailable(definition: ConnectorDefinition): PluginConnectionStatus {
  return {
    state: 'unavailable',
    reason: `此授权方式需要消息通道配置界面。请打开依赖插件的配置，完成验证与消息路由。${definition.setup?.instructions ?? ''}`,
  };
}
async function status(
  context: PluginControlContext,
  definition: ConnectorDefinition,
): Promise<PluginConnectionStatus> {
  const rows = await connections(context, definition);
  const ready = rows.find((row) => row.health === 'ready');
  if (ready) {
    return { state: 'connected', ...(ready.account ? { account: { name: ready.account } } : {}) };
  }
  if (definition.auth === 'qr') {
    return unavailable(definition);
  }
  return {
    state: rows.length ? 'disconnected' : 'needs-config',
    reason: '请填写消息通道凭据后连接；消息接收与发送需在消息通道配置中另行启用。',
  };
}
async function connect(
  context: PluginControlContext,
  definition: ConnectorDefinition,
  credential: Record<string, unknown>,
): Promise<PluginConnectionStatus> {
  if (definition.auth === 'qr') {
    return unavailable(definition);
  }
  if (!context.workspaceId) {
    return { state: 'unavailable', reason: '尚未选择工作区。请先选择工作区，再连接消息通道。' };
  }
  const rows = await connections(context, definition);
  // 多账号的取舍由原配置页负责，不能通过一个通用按钮覆盖全部账号。
  if (rows.length > 1) {
    return unavailable(definition);
  }
  const prior = rows[0];
  const auth = await call<AuthState>(context, 'connector.auth.begin', {
    provider: definition.id,
    credential,
    ...(prior ? { connectionId: prior.id } : {}),
  });
  if (auth.status !== 'confirmed') {
    await call(context, 'connector.auth.cancel', { id: auth.id });
    return {
      state: 'unavailable',
      reason: '消息通道尚未完成身份验证。请在依赖插件的配置中完成验证后重试。',
    };
  }
  try {
    await call(context, 'connector.configure', {
      id: auth.id,
      ...(prior ? { revision: prior.revision } : {}),
      draft: prior ?? {
        name: definition.name,
        workspaceId: context.workspaceId,
        receive: false,
        send: false,
        allowedSenders: [],
        allowedGroups: [],
        sandboxMode: 'read-only',
      },
    });
  } finally {
    await call(context, 'connector.auth.cancel', { id: auth.id }).catch(() => undefined);
  }
  return status(context, definition);
}
/** 凭据只传给消息通道所有者；不在适配插件或平台另建凭据存储。 */
export function createChannelConnectionControl(definition: ConnectorDefinition) {
  const guarded = async (
    action: () => Promise<PluginConnectionStatus>,
  ): Promise<PluginConnectionStatus> => {
    try {
      return await action();
    } catch {
      return {
        state: 'unavailable',
        reason: '消息通道或连接管理当前不可用。请检查依赖插件、工作区和凭据后重试。',
      };
    }
  };
  return defineConnection<PluginControlContext>({
    status: (context) => guarded(() => status(context, definition)),
    connect: (context, params) => guarded(() => connect(context, definition, params)),
    disconnect: (context) =>
      guarded(async () => {
        for (const row of await connections(context, definition)) {
          await call(context, 'connector.remove', { id: row.id, revision: row.revision });
        }
        return status(context, definition);
      }),
  });
}
