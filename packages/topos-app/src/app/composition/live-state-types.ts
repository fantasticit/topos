import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import {
  type QueueRestoring,
  type QueueSnapshots,
  type TranscriptState,
  type UiSession,
} from '@/features/conversation/model/index.js';
import { type RunLedger } from '@/features/diagnostics/model/index.js';
import { type FileEntry } from '@/features/file-sources/index.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';

import {
  type PluginCommandListing,
  type PluginCommandsRead,
} from '@/features/capabilities/model/index.js';

/*
 * 线上信封的形状与那一关逐字段重建住在 `client-envelope.ts`：这个文件顶在有效行上限上，
 * 而"协议长什么样"与"收到之后状态变成什么样"本来就是两件事。**转出去而不是各留一份**——
 * 现有的引用方（`host-bridge.ts` 等）照旧从这里拿，协议那一侧多一档时只改一个文件。
 */

export interface LiveState {
  /** 锁屏后是否阻止设备因空闲睡眠。 */
  readonly keepAwake: boolean;
  /** 是否发送任务状态的桌面通知。 */
  readonly clientNotifications: boolean;
  /**
   * 用户希望被怎么称呼（`desktop/config.json` 的 `displayName`）。**空串即还没问过**——
   * 引导页的第一步就看它。与 `ListedModel.displayName` 不是一回事，因此另起一个名字。
   */
  readonly userName: string;
  /**
   * 用户**明说过不用称呼他**（`desktop/config.json` 的 `nameSkipped`）。
   *
   * 与"还没问过"（`userName === ''`）不是一回事，两者混同的形态是：点了「跳过」，
   * 下次开机又是一整屏引导，唯一出口还是「跳过」——永远如此。
   */
  readonly nameSkipped: boolean;
  /**
   * **首轮拉取走完了没有。**
   *
   * `connected` 只说通道通了，不说数据到了：`bootstrapHost` 先发连接、随后才逐个去问
   * 工作区、模型、桌面设置。那几百毫秒里三样都是空，而"还没问过"与"问过了确实是空"
   * 在状态里长得一模一样——引导页于是整整齐齐地闪一下（用户实测到的就是这个）。
   *
   * 因此另立一个字段，而不是拿"某样数据非空"去推：一台真的什么都没有的新机器，
   * 那种推法永远推不出"问完了"。
   */
  readonly bootstrapped: boolean;
  readonly sessions: readonly UiSession[];
  /**
   * 各会话排着的那些还没执行的话（`session-queue.ts`）。
   *
   * **单独一张表，不挂进 `UiSession`**：`hydrate` 会整条重建 `sessions`，而归档那条路
   * 之后不 attach——挂在会话上的队列会消失且补不回来。
   */
  readonly queues: QueueSnapshots;
  /** 处在恢复空窗里的会话（S-APP-14）。 */
  readonly queueRestoring: QueueRestoring;
  /** attach 收尾快照已交付；包含无消息的会话，不以行数推断就绪。 */
  readonly readySessions: ReadonlySet<string>;
  readonly transcripts: Readonly<Record<string, TranscriptState>>;
  /** 两阶段展示物化尚未恢复的会话；与某一行 transcript 分开存放。 */
  readonly materializationPendingSessions: ReadonlySet<string>;
  /**
   * 这个客户端**见过哪几次运行、各自怎么收的场**（`run-ledger.ts`）。
   *
   * 与转录分开：转录记的是"屏幕上该出现什么"，台账记的是"哪一次运行、什么标识"。
   * 后者此前根本不存在——`runId` 一路带到了转录里，却只被拿去拼 React key，于是
   * 诊断页想 inspect 一次运行时，连它的标识都说不出来。
   */
  readonly runs: RunLedger;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly modelChannels: readonly ListedModelChannel[];
  readonly currentModelId: string | null;
  /**
   * **当前会话产出的文件**（通用文件来源，U15）：转录回放补行、`@` 候选与检视「产出」只读
   * 这一份（文件页由 owner 的隔离界面自己列，硬切 C3c）。
   */
  readonly files: readonly FileEntry[];
  /** 列举时来源按上限**没有回**的件数（转录顶上那句降级交代靠它）。 */
  readonly filesOmitted: number;
  /**
   * **此刻要在预览区里画的那个本机网页**（`topos-preview-open-url` D1）。
   *
   * `opened` 是**这是第几次打开**，不是时间戳：界面据它认出"这是一次新的打开"。
   * 拿地址当判据不行——同一个地址被打开两次是常事（扩展能力重跑一遍），而用户可能在中间
   * 把那一格关掉了；按地址去重的话它再也不会回来。
   *
   * 不进历史：这条信封不是帧（理由写在契约那一档上），因此重开会话时这里是 `null`。
   */
  readonly pagePreview: {
    readonly sessionId: string;
    readonly url: string;
    readonly opened: number;
  } | null;
  readonly experts: readonly ListedAsset[];
  /*
   * **这里从前有两格具名模型字段。** 它们是「哪一块能力用哪个模型」
   * 这条指派在主模型配置上的两个具名字段，现在住在能力块自己那一行里
   * （`CapabilityRow.models`）——配置跟着插件走。
   */
  /** 插件资产目录失效序号；每条 catalog 信封递增一次，驱动组合根重新读取。 */
  readonly catalogRevision: number;
  /** 各个能力块这一轮的处境。见 `CapabilityRow`。 */
  readonly capabilities: readonly CapabilityRow[];
  /** Host 已校验的通用插件目录；界面入口只从这里生成。 */
  readonly pluginCatalog: readonly PluginCatalogRow[];
  /**
   * 目录插件贡献的**斜杠命令**：生效的那张表，加上每一条没生效的记录。
   *
   * **被拒的那些也在这里**：不带的话，用户装了插件、命令没出现，而没有任何一处
   * 说得出为什么。读取失败时**保留上一份**，失败本身记在 `pluginCommandsRead`。
   */
  readonly pluginCommands: PluginCommandListing;
  /** 命令表最近一次读得怎么样；与「全部生效」（`ok` + 空表）是两个不同的值。 */
  readonly pluginCommandsRead: PluginCommandsRead;

  /**
   * host 当前**真正打开**的那个工作区。
   *
   * 它与界面上的选中项分开：选中是意图，这个是事实。两者一样时界面是对的；
   * 不一样说明装载还在路上——而此前根本没有这个事实，于是"换了空间但内容没换"
   * 在状态里表达不出来，界面也就无从知道。
   */
  readonly openedWorkspaceId: string | null;
  readonly connected: boolean;
  /** 上一条失败的机器可读码（`SESSION_LOCKED` 一类）。没有就是空串。 */
  readonly lastErrorCode: string;
  readonly lastErrorPluginIds: readonly string[];
  /** 仅连接故障在首轮数据成功载入后自动清除。 */
  readonly lastErrorSource: 'connection' | 'action';
  /** 上一次失败属于哪条会话。空串表示与会话无关。见 `LiveAction` 的 `error`。 */
  readonly lastErrorSessionId: string;
  /**
   * 用户最后发出去的那句话。
   *
   * 「强制接管」之后要**把它重发**——不留着的话用户得自己再打一遍，而他刚打过。
   */
  readonly lastUserText: string;
  /** 上一次提交点名的模型档案。接管之后的重发要用同一个，见 `app-flows` 的注释。 */
  readonly lastUserModelProfileId: string;
  readonly lastUserModelSelection?:
    import('@topos/ui/features/models/model/model-selection.js').ModelSelection | undefined;
  readonly lastUserInputId?: string | undefined;
  readonly lastUserThinkingValue?: string | undefined;
  readonly lastUserSessionId?: string | undefined;
  /** 上一次提交交给插件的附注（接管重发要原样带上）。 */
  readonly lastUserAnnotations?:
    Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
  /** 上一次提交交给引擎时的权限档（接管重发要原样带上）。 */
  readonly lastUserPermission?: import('@/shared/lib/slash.js').EnginePermissionChoice | undefined;
  readonly lastError: string;
}
