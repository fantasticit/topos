/**
 * 三方插件（P8 `topos-memory-plugins` §3–4）：**清单驱动、进程隔离**。
 *
 * `manifest.ts` 只做一件事——**在加载任何代码之前**把能力读出来并推出策略，
 * 那正是"权限审计能在加载代码之前完成"这句话的物理形态；`host.ts` 管进程的
 * 起、数、杀、交代与孤儿。
 *
 * **一处必须知道的现状**：出网限制的后端今天不存在（`SandboxPolicy` 没有网络字段，
 * `topos-sandbox` 把网络管控划为后续 change）。`EgressConfinement` 因此是**必填**端口——
 * 给不出限制手段却照样把「声明不碰网络」的插件起起来，就是沙箱 D7 要禁的静默透传。
 */
export {
  PLUGIN_ACTIVATIONS,
  PLUGIN_CAPABILITIES,
  PLUGIN_CONTRIBUTIONS,
  PLUGIN_ERROR_CODES,
  PLUGIN_STATUSES,
  PluginError,
  type PluginActivation,
  type PluginCapability,
  type PluginContribution,
  type PluginErrorCode,
  type PluginId,
  type PluginManifest,
  type PluginPolicy,
  type PluginState,
  type PluginStatus,
} from './types.js';

export {
  PLUGIN_MANIFEST_FIELD,
  auditPluginManifest,
  parsePluginManifest,
  pluginPolicyOf,
  shouldActivatePlugin,
  type PluginAudit,
  type PluginPackageSource,
} from './manifest.js';

export {
  DEFAULT_PLUGIN_TIMEOUT_MS,
  createPluginHost,
  orphanPluginsOf,
  pluginEntryArgv,
  type EgressConfinement,
  type InstalledPlugin,
  type PluginHost,
  type PluginHostOptions,
  type PluginRecord,
} from './host.js';

export {
  TOOL_INPUT_ENV,
  TOOL_NAME_FLAG,
  callPluginTool,
  type PluginToolCallOptions,
} from './tool-call.js';

export { createPluginTools, type PluginToolsOptions } from './plugin-tools.js';
