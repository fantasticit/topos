import type {
  AgentConfig,
  AgentEventSink,
  AuxiliaryModelPortOptions,
  EmbeddingCallPort,
  ExpertSource,
  InputResponder,
  LoadedExpertPackage,
  RunContext,
  Tool,
  WorkspaceContext,
} from '@topos/core';
import type { DocumentRenderAccess } from './document-render-access.js';
import type { PluginExtensionSlotAccess } from './extension-slot-access.js';
import type { PluginRunSummon } from './summon-provider.js';

/**
 * 运行贡献可用的 owner-scoped 辅助模型调用面。
 *
 * 平台只允许访问当前插件 manifest 声明的槽；档案、协议与密钥都不进入插件 API。
 */
export interface PluginAuxiliaryModelAccess {
  embedding(key: string, options?: AuxiliaryModelPortOptions): EmbeddingCallPort | undefined;
  completePrompt(
    key: string,
    options?: AuxiliaryModelPortOptions,
  ): ((prompt: string, signal?: AbortSignal) => Promise<string>) | undefined;
}

/** 一次 agent 运行向所有插件公开的领域无关事实；平台不解释插件如何使用这些资产。 */
export interface PluginRunContext {
  readonly workspace: WorkspaceContext;
  /** 当前 contribution owner 的 manifest 槽所能使用的辅助模型端口。 */
  readonly auxiliaryModels?: PluginAuxiliaryModelAccess | undefined;
  /** 本轮主模型的通用只读事实；空对象表示组合根不知道更多信息。 */
  readonly model: {
    readonly contextWindowTokens?: number | undefined;
  };
  /** 组合根对本轮模型行为的通用只读策略；空对象表示未授权可选行为。 */
  readonly policy: {
    readonly automaticModelHistoryRewrite?: boolean | undefined;
  };
  /** 本轮可解析的专家来源；插件按需消费，平台不解释专家的领域语义。 */
  readonly experts: ExpertSource;
  readonly expertPackages: readonly LoadedExpertPackage[];
  readonly selectedExpertPackageId?: string | undefined;
  /** 本轮所属会话；组合根不在会话里装配时缺席。 */
  readonly sessionId?: string | undefined;
  /** 组合根进程的环境变量快照（只读）；插件按需取自己声明过的键与凭据。 */
  readonly environment?: Readonly<Record<string, string | undefined>> | undefined;
  /** 这段对话带着谁（开放召唤引用，G4）；组合根不支持召唤时缺席。 */
  readonly summon?: PluginRunSummon | undefined;
  /** 平台按沙箱权限档位授权给派生执行体的额外可写根；不给即没有额外授权。 */
  readonly delegatedWritableRootsByMode?:
    | {
        readonly readOnly: readonly string[];
        readonly workspaceWrite: readonly string[];
        readonly workspaceRootIdentity?: string | undefined;
      }
    | undefined;
  /**
   * 文档渲染平台资源；只交给在 `platformNeeds.documentRender` 里申请了它的运行贡献。
   * 组合根没有具体化它时缺席——插件按「能力不在」处理，不报错。
   */
  readonly documentRender?: DocumentRenderAccess | undefined;
}

/** 插件对本轮配置口袋、提示词变量与动态标志的原子投影。 */
export interface PluginRunMaterialization {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  readonly promptVars?: Readonly<Record<string, string>> | undefined;
  /** 只能给本插件的提示词贡献已声明的动态标志赋值。 */
  readonly promptFlags?: Readonly<Record<string, boolean>> | undefined;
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
  /** Agent 已完成装配；需要最终工具表的附件在真正起跑前完成回填。 */
  ready?(agent: { readonly tools: readonly Tool[] }, config: AgentConfig): void | Promise<void>;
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
  /** 此运行贡献实际消费的 owner-scoped 辅助模型槽；每一项都必须由同 owner manifest 声明。 */
  readonly auxiliaryModelSlots?: readonly string[] | undefined;
  /** 物化前就能裁决的平台资源需求；组合根只按最终启用贡献汇总，不识别插件 id。 */
  readonly platformNeeds?:
    | {
        readonly delegatedWritableRoots?: boolean | undefined;
        /** 派生执行体获准写入的工作区相对目录；平台负责校验并物化绝对路径。 */
        readonly delegatedWritableRootDirnames?: readonly string[] | undefined;
        /** 申请文档渲染平台资源（`PluginRunContext.documentRender`）。 */
        readonly documentRender?: boolean | undefined;
      }
    | undefined;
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
