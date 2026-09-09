import type { ComponentType } from 'react';
import type { HostBridge } from './rpc.js';
import type { ListedWorkspace } from './platform/host/contracts/workspace-listings.js';
import type { ListedModel } from './platform/host/contracts/model-listings.js';
import type { LaunchpadAsset } from './features/skill-catalog/model/launchpad-asset.js';
import type { SummonCard } from './features/skill-catalog/model/summon-catalog.js';
import type { ConnectorPort } from './features/connectors/model/index.js';
import type { SummonRef } from '@topos/core/protocol';
import type { ComposerSendShortcut } from './composer-shortcut.js';
export interface CapabilityRow {
  readonly id: string;
  readonly enabled: boolean;
}
export interface SurfaceReferenceFile {
  readonly id: string;
  readonly name: string;
  readonly origin: 'workspace' | 'session';
}
export interface SurfaceReferenceFilesHint {
  readonly status: 'loading' | 'ready' | 'failed';
  readonly truncated: boolean;
  readonly unreferenceable: number;
}
export interface SurfaceSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly phase: 'idle' | 'running' | 'queued' | 'needs-input' | 'error';
  readonly title?: string | undefined;
  readonly preview?: string | undefined;
  readonly assistantName?: string | undefined;
  readonly createdAt?: number | undefined;
  readonly summon?: SummonRef | undefined;
}
/** 页面只接收平台能力，不认识宿主状态或路由实现。 */
export interface SurfaceContext {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly assets: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly connectors: ConnectorPort | undefined;
  readonly capabilities: readonly CapabilityRow[];
  readonly referenceFiles?: readonly SurfaceReferenceFile[] | undefined;
  readonly referenceFilesHint?: SurfaceReferenceFilesHint | undefined;
  readonly sessions?: readonly SurfaceSession[] | undefined;
  readonly currentSessionId?: string | undefined;
  readonly composerSendShortcut?: ComposerSendShortcut | undefined;
  readonly onOpenReferenceFiles?: (() => void) | undefined;
  /**
   * 用系统目录选择器选一个**本机绝对路径**。宿主给不出时**不给这一格**——
   * 浏览器的 `showDirectoryPicker` 只拿得到目录名，交上来的会是 `project` 而不是
   * `/Users/me/project`，那比没有更糟。界面据它决定摆不摆那个按钮。
   */
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  readonly onOpenSession?: ((sessionId: string) => void) | undefined;
  readonly onWorkspace: (id: string) => void;
  readonly onCompose: (text: string) => void;
  readonly onConfigureModel: () => void;
  readonly onManagePlugins?: (() => void) | undefined;
  readonly onManageSkills: () => void;
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  readonly onSubmitCollaboration?: ((ref: SummonRef, prompt: string) => void) | undefined;
}
export interface SurfaceProps {
  readonly active: boolean;
  readonly context: SurfaceContext;
}
export interface SurfaceDefinition {
  readonly id: string;
  readonly capabilityId: string;
  readonly title: string;
  readonly icon: string;
  /** `workbench` 页面自带顶部定位与二级导航，不再套普通管理页标题和内边距。 */
  readonly layout?: 'page' | 'workbench' | undefined;
  readonly Component: ComponentType<SurfaceProps>;
}
