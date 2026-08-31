/**
 * `Shell`（`App.tsx`）的入参类型。**单独成文件**：`App.tsx` 已经贴着 `max-lines`
 * 的 500 行上限，这一整块类型声明本身不含任何逻辑，抽出去零风险，且让 `App.tsx`
 * 留出余量给以后的新增（比如这次接进来的 `ActiveDock`）。
 */
import type { HostActions } from './host-actions.js';
import type { UiServicesFactory } from '@topos/ui-extension';
import type { SubmitErrorProps } from './SubmitError.js';
import type { KernelPluginListing } from './kernel-plugin-commands.js';
import type { PluginCommandListing } from './plugin-slash-commands.js';
import type { RequestAnswer } from './pending-request.js';
import type { buildPayload } from './slash.js';
import type { TranscriptState } from './transcript-model.js';
import type { DiagnosticsPort } from './use-observability.js';
import type { SessionQueuePort } from './use-session-queue.js';
import type { AppState, AppAction } from './app-state.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';
import type { ListedModel, ListedWorkspace, CapabilityRow } from './live-state.js';

export interface ShellProps {
  /** 插件 mount 可见的通用能力代理；不得放入领域专属端口。 */
  uiServices?: UiServicesFactory | undefined;
  state: AppState;
  dispatch: (action: AppAction) => void;
  /** 用户希望被怎么称呼。起始页拿它打招呼；空串即还没填过。 */
  userName: string;
  transcript: TranscriptState;
  /** 有可见输出的历史运行墙钟，按完整转录的助手轮次对齐；缺席时不编造数值。 */
  historicalDurations?: readonly (number | undefined)[] | undefined;
  historicalFinishedAts?: readonly (number | undefined)[] | undefined;
  /** 与历史助手轮次对齐的原运行标识，用于恢复每轮产物归属。 */
  historicalRunIds?: readonly (string | undefined)[] | undefined;
  liveConnected: boolean;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  /** 十一个能力块。**与内核级插件分开**，见 `CapabilityPane`。 */
  capabilities: readonly CapabilityRow[];
  /**
   * **内核级插件**：运行时从 `<home>/plugins/` 装进来的那些。与能力块分开的字段，
   * 理由见 `KernelPluginPane`——它唯一的闸是用户的一次点头；停用撤得回能力面，
   * 但撤不回已经载入的代码（那一半要重启）。
   */
  kernelPlugins: KernelPluginListing;
  /**
   * 这些插件贡献的**斜杠命令**：生效的那张表进输入框，没生效的那些进插件页。
   *
   * 两处都必须接：只接前者的话，用户装了插件、命令没出现，而没有任何一处说得出
   * 为什么；只接后者的话，插件页上写着"某条命令未启用"，而生效的那些一条也用不了。
   */
  pluginCommands: PluginCommandListing;
  /**
   * 当前会话还排着的那些话，以及对它们的四种操作。
   *
   * **不给即排队条整条不渲染**：没连上后台服务、或者还没
   * 有当前会话时就是这一档，摆一根点了没反应的条比不摆更糟。
   */
  queue?: SessionQueuePort | undefined;
  /** 当前会话中可直接联系的 Agent 与持久消息记录。 */
  /** 界面能对宿主做的那些事，已绑好当前工作区。**不给即那些入口都不出现**。 */
  actions?: HostActions | undefined;
  /** 统计、自检、inspect 与失败清单。**不给即设置里那两格不出现**。 */
  diagnostics?: DiagnosticsPort | undefined;
  /** 用户级与当前工作区的长期记忆。没连上宿主时不给，设置入口随之隐藏。 */
  /** 用户级 MCP 服务器管理。 */
  lastError: string;
  /** 输入框旁边那条失败提示的全部入参（含码与「强制接管」）。见 `submitErrorOf`。 */
  submitError?: SubmitErrorProps | undefined;
  current: AppState['sessions'][number] | undefined;
  composerPlacement: 'launchpad' | 'transcript' | 'hidden';
  /**
   * 选中一个工作区。**此前这个口子是空的**——`AppSidebar` 声明了它，而这里
   * 从没传过，于是点一个空间只改了本地 state，host 完全不知道，会话与资料库
   * 还是上一个工作区的。
   */
  onSelectWorkspace: (workspaceId: string) => void;
  /** 新建一个空间并立刻打开它。 */
  onCreateWorkspace: (workspaceId: string, root?: string) => void;
  onNew: () => void;
  onSend: (payload: ReturnType<typeof buildPayload>) => void;
  onStop: () => void;
  onAnswer: (payload: RequestAnswer) => void;
  onSaveModel: (draft: Record<string, unknown>) => void;
  /** 改称呼。引导页问过一次，但那是**唯一**一次——没有这个口子就再也改不了。 */
  onSaveName: (displayName: string) => void;
  /** 保存输入框的发送快捷键。不给即设置里不摆一个无法持久化的选项。 */
  onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  /** 点击输入框的用量入口时，按当前会话即时读取模型上下文明细。 */
  onSelectModel: (profileId: string) => void;
}
