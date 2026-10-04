import type { PluginDataScopeIdentity } from './data-scope.js';
import type { PluginIdentity } from './index.js';

export interface PluginSlotLease<T = unknown> {
  readonly owner: PluginIdentity;
  readonly scope?: PluginDataScopeIdentity | undefined;
  value(): T;
  release(): void;
}

/** 插件读取声明式扩展槽的只读平台资源。 */
export interface PluginExtensionSlotAccess {
  consumers(id: string): readonly PluginSlotLease[];
}
