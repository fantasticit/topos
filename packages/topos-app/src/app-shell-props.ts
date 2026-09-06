import type { ConnectorPort } from './connector-commands.js';
/**
 * `Shell`（`App.tsx`）的入参类型。**单独成文件**：`App.tsx` 已经贴着 `max-lines`
 * 的 500 行上限，这一整块类型声明本身不含任何逻辑，抽出去零风险，且让 `App.tsx`
 * 留出余量给以后的新增（比如这次接进来的 `ActiveDock`）。
 */
import type { HostActions } from './host-actions.js';
import type { SubmitErrorProps } from './SubmitError.js';
import type { KernelPluginListing } from './kernel-plugin-commands.js';
import type { PluginCommandListing } from './plugin-slash-commands.js';
import type { TeamBoardData } from './team-board-data.js';
import type { RequestAnswer } from './pending-request.js';
import type { buildPayload } from './slash.js';
import type { TranscriptState } from './transcript-model.js';
import type { SummonRef, WorkItemView } from '@topos/core/protocol';
import type { DormantSkillsPort } from './use-dormant-skills.js';
import type { DiagnosticsPort } from './use-observability.js';
import type { MemoryPort } from './use-memory.js';
import type { McpPort } from './use-mcp.js';
import type { TeamPicker } from './use-team-picker.js';
import type { SummonPort } from './use-summon.js';
import type { SessionQueuePort } from './use-session-queue.js';
import type { WorkspaceFilesPort } from './use-workspace-files.js';
import type { AppState, AppAction, LaunchpadAsset } from './app-state.js';
import type { ComposerSendShortcut } from './composer-shortcut.js';
import type { ContextUsage } from './context-usage.js';
import type { SubagentLogPort } from './subagent-log.js';
import type {
  ListedAsset,
  LibraryRow,
  ListedModel,
  ListedModelChannel,
  ListedWorkspace,
  CapabilityRow,
} from './live-state.js';

export interface ShellProps {
  state: AppState;
  dispatch: (action: AppAction) => void;
  assets: readonly LaunchpadAsset[];
  /** 用户希望被怎么称呼。起始页拿它打招呼；空串即还没填过。 */
  userName: string;
  /** 锁屏后是否保持设备唤醒。 */
  keepAwake: boolean;
  /** 是否发送任务状态通知。 */
  clientNotifications: boolean;
  transcript: TranscriptState;
  /** 有可见输出的历史运行墙钟，按完整转录的助手轮次对齐；缺席时不编造数值。 */
  historicalDurations?: readonly (number | undefined)[] | undefined;
  historicalFinishedAts?: readonly (number | undefined)[] | undefined;
  /** 与历史助手轮次对齐的原运行标识，用于恢复每轮产物归属。 */
  historicalRunIds?: readonly (string | undefined)[] | undefined;
  /**
   * 当前会话那棵**工作项树的完整投影**（`LiveState.workTrees[sessionId]`）。
   *
   * 与 `transcript` 并列而不是从它里面算：`TranscriptState.rows` 是「这条会话见过的
   * 那部分」（`transcript-work.ts` 的 `resetRows` 明写没见过的项不建行），拿它去断言
   * 事实会分母缺项、画依赖会悬空边——而长运行与跨会话正是活动面板存在的全部理由
   * （`topos-team-activity` design.md D5）。
   *
   * **不给即退化成只有转录那一半**：面板照常显示这条会话里跑着的东西，只是没有
   * 进度与依赖两格。
   */
  workTree?: readonly WorkItemView[] | undefined;
  liveConnected: boolean;
  workspaces: readonly ListedWorkspace[];
  models: readonly ListedModel[];
  currentModelId: string | null;
  library: readonly LibraryRow[];
  skills: readonly ListedAsset[];
  experts: readonly ListedAsset[];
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
  teams: readonly string[];
  board: TeamBoardData;
  /**
   * 输入框 `+` 号里那一档。**与上面的 `teams` 分开**：那一份是工作区自己登记的
   * （看板用它），这一份还含包自带的那几个——选择器要的是"我能选什么"。
   */
  teamPicker?: TeamPicker | undefined;
  /**
   * 专家与专家团：目录页、`/` 与 `+` 里那两档、输入框下方那枚芯片，**四处共用这一份**。
   * **不给即那四处都不出现**（与 `actions` / `diagnostics` 同一套待遇），不是点了没反应。
   */
  summon?: SummonPort | undefined;
  /**
   * 当前会话还排着的那些话，以及对它们的四种操作。
   *
   * **不给即排队条整条不渲染**（与 `summon` 同一套待遇）：没连上后台服务、或者还没
   * 有当前会话时就是这一档，摆一根点了没反应的条比不摆更糟。
   */
  queue?: SessionQueuePort | undefined;
  /**
   * 用户放进这个工作区的那些文件（`uploads/`）。**`@` 候选的第二类**，与资料库
   * 那一份（`library`）分开：产物是模型的产出，这一类是用户给模型的输入，因此
   * **不受会话过滤**（理由全文在 `workspace-files.ts`）。
   *
   * **不给即 `@` 里那一组不出现**，与 `summon` / `queue` 同一套待遇。
   */
  workspaceFiles?: WorkspaceFilesPort | undefined;
  /**
   * 技能页上那句「另有 N 个技能由已安装的专家提供」。**不给即那一句不出现。**
   *
   * 它是「自带技能跟着主人走」那条裁决的必要配套：没有它，用户装了一批专家包而
   * 技能页上一份都不出现，屏幕上是一片正常的空白（`AppPanes.tsx` 那一栏上有全文）。
   */
  dormantSkills?: DormantSkillsPort | undefined;
  /**
   * 从目录页召唤一位：**开一个新任务**并把开场白（第二个入参）填进输入框。
   * **不给即目录页那条召唤通栏与「试试这样问我」都不摆**。与 `summon.onSummon`
   * （落在当前会话上的那一条）刻意分开，理由在 `AppPanes.tsx` 那一栏上。
   */
  onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  /** 界面能对宿主做的那些事，已绑好当前工作区。**不给即那些入口都不出现**。 */
  actions?: HostActions | undefined;
  /** 统计、自检、inspect 与失败清单。**不给即设置里那两格不出现**。 */
  diagnostics?: DiagnosticsPort | undefined;
  /** 用户级与当前工作区的长期记忆。没连上宿主时不给，设置入口随之隐藏。 */
  memory?: MemoryPort | undefined;
  /** 用户级 MCP 服务器管理。 */
  mcp?: McpPort | undefined;
  connectors?: ConnectorPort | undefined;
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
  readonly modelChannels: readonly ListedModelChannel[];
  readonly onModelAction: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** 改称呼。引导页问过一次，但那是**唯一**一次——没有这个口子就再也改不了。 */
  onSaveName: (displayName: string) => void;
  onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  onSaveClientNotifications?: ((enabled: boolean) => Promise<void>) | undefined;
  /** 保存输入框的发送快捷键。不给即设置里不摆一个无法持久化的选项。 */
  onSaveComposerSendShortcut?: ((shortcut: ComposerSendShortcut) => void) | undefined;
  /** 点击输入框的用量入口时，按当前会话即时读取模型上下文明细。 */
  onLoadContextUsage?: (() => Promise<ContextUsage>) | undefined;
  /**
   * 点开一张子代理卡片上的「查看执行记录」时，按需回读它自己那条会话日志。
   *
   * **只读**：这一块不提供任何回写入口（理由见 `subagent-log.ts` 的文件头）。
   * **不给即那个入口不出现**——没连上后台服务、还没有当前会话时就是这一档。
   */
  subagentLog?: SubagentLogPort | undefined;
  onSelectModel: (profileId: string) => void;
  onRetrieve: (id: string) => Promise<{ mediaType: string; bytes: string } | undefined>;
}
