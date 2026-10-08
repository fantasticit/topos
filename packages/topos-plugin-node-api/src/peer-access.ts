export interface PluginPeerCallOptions {
  /** 调用方自己的中止信号（通常即本次 control 的 `signal`）；目标代排空时平台另行中止。 */
  readonly signal?: AbortSignal | undefined;
}

/**
 * 插件间 control 调用。授权是声明式的：目标必须出现在调用方清单的
 * `capability.dependencies`（必需或可选）中，方法必须在目标清单的 `declares.controls` 中；
 * 未声明一律拒绝（`PLUGIN_PEER_UNDECLARED`），目标不在 active 或调用方已换代时拒绝
 * （`PLUGIN_PEER_UNAVAILABLE`）。调用经目标侧在途账本，目标排空时同样中止。
 */
export interface PluginPeerAccess {
  call<T = unknown>(
    targetPluginId: string,
    method: string,
    params?: Readonly<Record<string, unknown>>,
    options?: PluginPeerCallOptions,
  ): Promise<T>;
}
