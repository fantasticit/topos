/** 带归属的初始化错误让组合根能够隔离失败插件，而非猜测业务类型。 */
export class PluginScopeInitializationError extends Error {
  constructor(
    readonly pluginId: string,
    readonly serviceKey: string,
    cause: unknown,
  ) {
    super(`插件 ${pluginId} 的服务 ${serviceKey} 初始化失败。`, { cause });
    this.name = 'PluginScopeInitializationError';
  }
}
