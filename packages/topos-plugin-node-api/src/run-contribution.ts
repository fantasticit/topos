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

/** 运行真正占用模型与并发预算前，插件可先规划一段需要用户完成的准备工作。 */
export interface PluginRunPreparationContext extends PluginRunContext {
  readonly sessionId: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly input: InputResponder;
  readonly signal: AbortSignal;
  readonly extensionSlots?: PluginExtensionSlotAccess | undefined;
}

/** `prepare` 只做轻量规划；真正可能长时间等待用户的工作由平台在预算外调用 `wait`。 */
export interface PluginRunPreparation {
  wait(): void | Promise<void>;
}

export interface PluginRunContribution {
  materialize(
    context: PluginRunContext,
  ): PluginRunMaterialization | Promise<PluginRunMaterialization>;
  prepare?(
    context: PluginRunPreparationContext,
  ): PluginRunPreparation | undefined | Promise<PluginRunPreparation | undefined>;
  attach?(context: PluginRunAttachmentContext): PluginRunAttachment | Promise<PluginRunAttachment>;
}

export function runContribution(contribution: PluginRunContribution): PluginRunContribution {
  return Object.freeze(contribution);
}
