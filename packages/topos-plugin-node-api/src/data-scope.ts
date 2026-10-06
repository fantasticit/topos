import type { PluginIdentity } from './index.js';
import type { PluginExtensionSlotAccess } from './extension-slot-access.js';

export type PluginDataScopeKind = 'user' | 'workspace' | 'session' | 'run';

export interface PluginDataScopeIdentity {
  readonly plugin: PluginIdentity;
  readonly kind: PluginDataScopeKind;
  readonly id: string;
  readonly epoch: number;
}

export interface PluginDataScopeHandle {
  assertActive(): PluginDataScopeIdentity;
  /** 先登记再启动资源；作用域失效时同步封口，回调负责异步回收。 */
  onInvalidate(listener: () => void): () => void;
}

/** 组合根仅按能力名暴露窄端口；返回的代理在每次属性读取与方法调用前校验 scope epoch。 */
export interface PluginPlatformAccess<K extends PluginDataScopeKind = PluginDataScopeKind> {
  readonly kind: K;
  capability<T extends object>(id: string): T | undefined;
}

export interface PluginScopeContext<K extends PluginDataScopeKind> {
  readonly scope: PluginDataScopeHandle;
  readonly parent: PluginDataScopeHandle | undefined;
  readonly platform: PluginPlatformAccess<K>;
  readonly slots: PluginExtensionSlotAccess;
  readonly kind: K;
}

export interface PluginScopeResource {
  /** 停止接收新工作并结算在途工作；子作用域资源此时仍可用。 */
  quiesce?(): void | Promise<void>;
  close(): void | Promise<void>;
}

export interface PluginLifecycleContribution {
  openUser?(
    context: PluginScopeContext<'user'>,
  ): PluginScopeResource | Promise<PluginScopeResource>;
  openWorkspace?(
    context: PluginScopeContext<'workspace'>,
  ): PluginScopeResource | Promise<PluginScopeResource>;
  openSession?(
    context: PluginScopeContext<'session'>,
  ): PluginScopeResource | Promise<PluginScopeResource>;
  openRun?(context: PluginScopeContext<'run'>): PluginScopeResource | Promise<PluginScopeResource>;
}
