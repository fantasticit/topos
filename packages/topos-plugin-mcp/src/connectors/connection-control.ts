import {
  defineConnection,
  type PluginControlContext,
  type PluginConnectionStatus,
} from '@topos/plugin-node-api';
import type { McpConnectorProvider } from './types.js';

const OWNER = '@topos/plugin-mcp';
interface Server {
  readonly id: string;
  readonly enabled: boolean;
}
type Status = PluginConnectionStatus;
async function call<T>(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  if (!context.peers) {
    throw new Error('连接管理未就绪，请启用依赖插件后重试。');
  }
  return context.peers.call<T>(OWNER, method, params, { signal: context.signal });
}
async function serversOf(context: PluginControlContext, provider: McpConnectorProvider) {
  const listing = await call<{ servers: Server[] }>(context, 'mcp.list');
  return listing.servers.filter((row) => provider.definition.serverIds.includes(row.id));
}
function unavailable(provider: McpConnectorProvider): Status {
  return {
    state: 'unavailable',
    reason: `当前授权流程尚未提供系统浏览器回调接入。请打开依赖插件的配置完成授权，再重新读取状态。${provider.definition.setup.introduction}`,
  };
}
async function statusOf(
  context: PluginControlContext,
  provider: McpConnectorProvider,
): Promise<Status> {
  const servers = await serversOf(context, provider);
  if (servers.some((row) => row.enabled)) {
    return { state: 'connected' };
  }
  if (provider.definition.setup.kind !== 'credentials') {
    return unavailable(provider);
  }
  return {
    state: servers.length ? 'disconnected' : 'needs-config',
    reason: '请填写连接凭据并连接。系统会验证服务可用后启用工具。',
  };
}
async function connect(
  context: PluginControlContext,
  provider: McpConnectorProvider,
  fields: Record<string, unknown>,
): Promise<Status> {
  if (provider.definition.setup.kind !== 'credentials' || !provider.createDraft) {
    return unavailable(provider);
  }
  if (context.workspaceId === undefined) {
    return { state: 'unavailable', reason: '验证工具服务需要工作区。请先选择工作区，再重新连接。' };
  }
  const draft = provider.createDraft(fields);
  await call(context, 'mcp.upsert', { server: draft });
  const result = await call<{ test: { ok: boolean } }>(context, 'mcp.activate', { id: draft.id });
  if (!result.test.ok) {
    return { state: 'error', reason: '服务未通过连接验证。请检查凭据和网络后重新连接。' };
  }
  return statusOf(context, provider);
}
/** 在连接器自身注册，存储与会话清理由已声明依赖经 peers 执行。 */
export function createMcpConnectionControl(provider: McpConnectorProvider) {
  const guarded = async (
    action: () => Promise<PluginConnectionStatus>,
  ): Promise<PluginConnectionStatus> => {
    try {
      return await action();
    } catch {
      return {
        state: 'unavailable',
        reason: '连接管理或外部服务当前不可用。请检查依赖插件、工作区、凭据与网络后重试。',
      };
    }
  };
  return defineConnection<PluginControlContext>({
    status: (context) => guarded(() => statusOf(context, provider)),
    connect: (context, params) => guarded(() => connect(context, provider, params)),
    disconnect: (context) =>
      guarded(async () => {
        for (const server of await serversOf(context, provider)) {
          await call(context, 'mcp.remove', { id: server.id });
        }
        return statusOf(context, provider);
      }),
  });
}
