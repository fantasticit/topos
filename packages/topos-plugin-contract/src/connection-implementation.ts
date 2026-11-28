import type { PluginConnectionStatus } from './connection-declaration.js';

export const CONNECTION_CONTRIBUTION_KIND = 'connection';
export const CONNECTION_CONTRIBUTION_ID = 'connection';
const CONNECTION_API = 'topos.connection.v1';
export type PluginConnectionOperation = 'status' | 'connect' | 'disconnect';
export type PluginConnectionConnectResult =
  PluginConnectionStatus | { readonly authorizationUrl: string };
export interface PluginConnectionImplementation<Context> {
  status(context: Context): Promise<PluginConnectionStatus>;
  connect(
    context: Context,
    params: Record<string, unknown>,
  ): Promise<PluginConnectionConnectResult>;
  disconnect(context: Context): Promise<PluginConnectionStatus | void>;
}
export interface PluginConnectionContribution<
  Context,
> extends PluginConnectionImplementation<Context> {
  readonly api: typeof CONNECTION_API;
  register<Handle>(registrar: {
    register(kind: string, id: string, value: unknown): Handle;
  }): Handle;
}

/** 激活与调用共用形状判据；不接受没有公开契约标记的任意对象。 */
export function isConnectionContribution<Context = unknown>(
  value: unknown,
): value is PluginConnectionContribution<Context> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const row = value as Readonly<Record<string, unknown>>;
  return (
    row.api === CONNECTION_API &&
    typeof row.status === 'function' &&
    typeof row.connect === 'function' &&
    typeof row.disconnect === 'function'
  );
}

/** 固定贡献键由平台契约拥有；插件只提交实现，不声明通道方法的稳定标识。 */
export function defineConnection<Context>(
  implementation: PluginConnectionImplementation<Context>,
): PluginConnectionContribution<Context> {
  const contribution: PluginConnectionContribution<Context> = Object.freeze({
    ...implementation,
    api: CONNECTION_API,
    register<Handle>(registrar: {
      register(kind: string, id: string, value: unknown): Handle;
    }): Handle {
      return registrar.register(
        CONNECTION_CONTRIBUTION_KIND,
        CONNECTION_CONTRIBUTION_ID,
        contribution,
      );
    },
  });
  if (!isConnectionContribution(contribution)) {
    throw new Error('连接实现必须提供状态、连接与断开方法。');
  }
  return contribution;
}
