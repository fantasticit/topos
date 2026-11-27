import type { ProcessContext } from '@topos/core';
import type { PluginAgentAccess, PluginPeerAccess } from '@topos/plugin-node-api';

/** 自动化插件消费的标准平台子集；桌面宿主类型不得越过这条边界。 */
export interface AutomationPlatformContext {
  readonly sessions?: import('@topos/plugin-node-api').PluginSessionAccess | undefined;
  readonly processTasks?: import('@topos/plugin-node-api').PluginProcessTaskAccess | undefined;
  readonly workspace?: import('@topos/plugin-node-api').PluginWorkspaceAccess | undefined;
  readonly runtime?: ProcessContext | undefined;
  readonly userId?: string | undefined;
  readonly agent?: PluginAgentAccess | undefined;
  readonly peers?: PluginPeerAccess | undefined;
}

export interface AutomationOwner {
  readonly process: ProcessContext;
  readonly userId: string;
}

export interface AutomationAgentRuntime extends AutomationOwner {
  readonly agent: PluginAgentAccess;
  readonly peers?: PluginPeerAccess | undefined;
}
