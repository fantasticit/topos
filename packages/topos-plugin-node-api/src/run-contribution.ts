import type {
  AgentConfig,
  AgentEventSink,
  InputResponder,
  LoadedExpertPackage,
  RunContext,
  WorkspaceContext,
} from '@topos/core';
import type { PluginExtensionSlotAccess } from './extension-slot-access.js';

/** 一次 agent 运行向所有插件公开的领域无关事实；平台不解释插件如何使用这些资产。 */
export interface PluginRunContext {
  readonly workspace: WorkspaceContext;
  readonly expertPackages: readonly LoadedExpertPackage[];
  readonly selectedExpertPackageId?: string | undefined;
}

/** 插件对本轮配置口袋与提示词变量的原子投影。 */
export interface PluginRunMaterialization {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  readonly promptVars?: Readonly<Record<string, string>> | undefined;
  /** 能力所有者声明可追加到专家白名单的只读/按需工具；未注册的名字会被忽略。 */
  readonly optionalExpertToolNames?: readonly string[] | undefined;
}

/** 组合根已完成基础装配后，运行插件可在同一条生命周期上继续变换 AgentConfig。 */
export interface PluginRunAttachmentContext {
  readonly run: RunContext;
  readonly config: Readonly<Partial<AgentConfig>>;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly input: InputResponder;
  readonly events: AgentEventSink;
  readonly extensionSlots?: PluginExtensionSlotAccess | undefined;
}

export interface PluginRunAttachment {
  readonly config: Readonly<Partial<AgentConfig>>;
  close(): void | Promise<void>;
}

export interface PluginRunContribution {
  materialize(
    context: PluginRunContext,
  ): PluginRunMaterialization | Promise<PluginRunMaterialization>;
  attach?(context: PluginRunAttachmentContext): PluginRunAttachment | Promise<PluginRunAttachment>;
}

export function runContribution(contribution: PluginRunContribution): PluginRunContribution {
  return Object.freeze(contribution);
}
