import type { ComponentType, ReactNode } from 'react';
import type { HostBridge } from './rpc.js';
import type { ListedWorkspace } from './platform/host/contracts/workspace-listings.js';
import type { ListedModel } from './platform/host/contracts/model-listings.js';
import type { LaunchpadAsset } from './features/launchpad/model/launchpad-asset.js';
import type { SummonCard } from './features/launchpad/model/summon-catalog.js';
import type { SummonRef } from '@topos/core/protocol';

/** 插件界面可见的宿主列表与召唤目录类型。**类型出口，不含运行时代码**；值与小部件见 `agent.ts`。 */
export type { ListedWorkspace } from './platform/host/contracts/workspace-listings.js';
export type { ListedModel, ModelModality } from './platform/host/contracts/model-listings.js';
export type { LaunchpadAsset } from './features/launchpad/model/launchpad-asset.js';
export type {
  SummonCard,
  SummonCatalog,
  SummonPerson,
} from './features/launchpad/model/summon-catalog.js';
export interface CapabilityRow {
  readonly id: string;
  readonly enabled: boolean;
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
/**
 * 小队目录里的一支，**只摆「能不能在这儿改」用得上的那几栏**。
 *
 * 写成结构类型而不是直接用 `SummonCard`：判这件事只用得上三栏，而页面那一侧
 * （提供这一屏的插件界面）手里的也正是这三栏。要一整张卡的话，页面就得为了判一个
 * 布尔值去认识宿主那份清单的全部形状。
 */
export interface TeamCatalogEntry {
  readonly id: string;
  /** 谁能解释这个 id（召唤目录的 `provider`）。 */
  readonly provider: string;
  readonly removable?: true | undefined;
}

export interface TeamCatalogSlotProps {
  /**
   * 这一支能不能在这儿改，**以及点了之后做什么——判据与动作是同一格**。
   *
   * 拆成「一个谓词 + 一个回调」的话，「能不能编辑」就会有两处各答一次：一处在页面
   * （`teamEditable`），一处在宿主渲染卡片时。两处迟早漂走，而漂走的表现是卡上摆着
   * 一枚点下去必然失败的笔。合成一格之后宿主只问「这张卡有没有编辑动作」。
   *
   * **不给即一张卡都不摆编辑入口。**
   */
  readonly editActionOf?: ((entry: TeamCatalogEntry) => (() => void) | undefined) | undefined;
  /** 这一支能不能删除，以及删除动作；不给即详情里不摆删除入口。 */
  readonly removeActionOf?:
    ((entry: TeamCatalogEntry) => (() => Promise<void>) | undefined) | undefined;
  /**
   * 页面在这一屏上改过几次小队。**变了就该重新取一次目录**——宿主那份清单没有推送，
   * 不看这一格的话，用户刚建完一支小队、回到目录里找不到它。
   */
  readonly revision: number;
}

export type TeamCatalogSlot = (props: TeamCatalogSlotProps) => ReactNode;

/**
 * Agent 目录里的一位，**只摆「这一位在这儿能做什么」用得上的那一栏**。
 *
 * 与 {@link TeamCatalogEntry} 同一形态、同一个理由：判这几件事只用得上标识，
 * 而页面那一侧（提供这一屏的插件界面）手里的档案本来就按标识索引。要一整张卡的话，
 * 页面就得为了答三个问题去认识宿主那份清单的全部形状。
 */
export interface AgentCatalogEntry {
  readonly id: string;
}

export interface AgentCatalogSlotProps {
  /**
   * 这一位**列不列**在 Agent 那一档上。**给 `true` 即这一张卡整个不出现。**
   *
   * 今天唯一的用处是把「运行时的影子」挡在外面（`topos-agent-modal-builders` D1）：
   * 早先按本机已装命令行自动生成的档案，那描述的是一条通道，
   * 不是一位能被指派任务的角色。**判据住在页面那一侧**——它要看档案的运行方式与
   * agent 名，而宿主那份清单上没有这两栏（`isRuntimeShadow` 上写着整条依据）。
   *
   * **不给即一条都不挡。** 命令行宿主没有这一屏，它本来就不会填这一格。
   */
  readonly omits?: ((agent: AgentCatalogEntry) => boolean) | undefined;
  /**
   * 这一位能不能在这儿改，**以及点了之后做什么——判据与动作是同一格**
   * （整条理由在 {@link TeamCatalogSlotProps.editActionOf} 上）。
   *
   * **不给即一张卡都不摆编辑入口**：随应用提供的那些正文住在包里，改不动。
   */
  readonly editActionOf?: ((agent: AgentCatalogEntry) => (() => void) | undefined) | undefined;
  /**
   * 这一位能不能在这儿删，以及删的动作。**与编辑分成两格**：随应用提供的那些两样都
   * 没有，自建的两样都有——今天两格恒同答，但它们问的是两件事，合成一格的话，
   * 哪天出现「改得动、删不得」就只能再拆回来。
   *
   * 删完目录该刷新这件事由 {@link AgentCatalogSlotProps.revision} 管，不由这个回调兼职。
   */
  readonly removeActionOf?:
    ((agent: AgentCatalogEntry) => (() => Promise<void>) | undefined) | undefined;
  /**
   * 页面在这一屏上改过几次 Agent。**变了就该重新取一次目录**——宿主那份清单没有推送，
   * 不看这一格的话，用户刚建完一位 Agent、回到目录里找不到它。
   */
  readonly revision: number;
}

export type AgentCatalogSlot = (props: AgentCatalogSlotProps) => ReactNode;

/**
 * **一个可以跑任务的运行时**，由宿主从外部运行时那一档的配置里读出来。
 *
 * 创建 Agent 时那张运行时表直接吃它（`topos-agent-runtime` D3）。从前那张表是
 * 「智能体」页自己扫一遍本机扫出来的，于是用户在运行时那一档配好的程序路径与模型，
 * 创建 Agent 时**用不上**——两边各扫一次、各存一份，而屏幕上没有一处说得出哪份作数。
 *
 * **写成结构类型，只摆列一张候选表用得上的那几栏**（与 `TeamCatalogEntry` 同一形态）：
 * 页面不必为此去认识提供这份配置的那个插件的全部形状，那会把一条 CLAUDE.md
 * 不认的横向依赖引进来。**组合是组合根的事**——填这一格的是宿主。
 *
 * `provider` 刻意是开放的字符串：**词表的主人是插件那一侧**，一个比界面新的宿主可以
 * 送来这里还不认识的一家，由页面按自己那份 `LOCAL_AGENT_PROVIDERS` 决定收不收。
 */
export interface AgentRuntimeOption {
  /** 运行时档案的标识（外部运行时那一档配置里的 `id`）。 */
  readonly id: string;
  /** 给人读的名字，例如「示例助手」。 */
  readonly name: string;
  readonly provider: string;
  /** 程序路径或命令名。**它就是那一档里用户填的那一格**，改了这里当场跟着变。 */
  readonly command: string;
  /** 那一档上配的模型。**没配就不给这个键**，界面据此决定要不要预填。 */
  readonly model?: string | undefined;
}

/** 页面只接收平台能力，不认识宿主状态或路由实现。 */
export interface SurfaceContext {
  readonly bridge: HostBridge | undefined;
  readonly workspaceId: string;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly assets: readonly LaunchpadAsset[];
  readonly summons: readonly SummonCard[];
  readonly capabilities: readonly CapabilityRow[];
  readonly sessions?: readonly SurfaceSession[] | undefined;
  readonly currentSessionId?: string | undefined;
  /**
   * **Agent 那一档的整片目录**（召唤得动的那些，连同这个工作区自建的），由宿主渲染。
   *
   * 它读的是 `summon.list`，而那套端口住在宿主这一侧。**不给时 owner 必须用自己已取得的
   * 可序列化目录渲染列表**——隔离 iframe 与命令行宿主都拿不到这份 React 函数，明确降级
   * 不能再是一片空白。
   *
   * **它与小队那一格一样是渲染函数，不是 `ReactNode`**（`topos-agent-modal-builders`
   * D2）。从前它只是一段已经求好值的界面，够用是因为自建 Agent 另有一张表摆在它下面，
   * 改与删都在那张表上。那张表撤了之后，**改、删、以及「这一位是运行时的影子，
   * 不列」这三件只有页面知道的事**都要递回去，而 `ReactNode` 一样都递不回。
   */
  readonly agentCatalogSlot?: AgentCatalogSlot | undefined;
  /**
   * **已安装的 Agent 小队目录**，与上面那一格同源同样式（卡片网格 + 详情弹窗）。
   *
   * 同样是渲染函数，理由同上：编辑动作住在页面里（读回原配置 → 组建表单），
   * 「目录该刷新了」也只有页面知道（刚在那一屏上存了一支）。
   *
   * **不给即那一屏退回一行一条的列表**（`preview.seam` 那条样板：缺省一个都不接，
   * 不接是明确的降级而不是错误）。命令行宿主本来就没有 `summon.list`。
   */
  readonly teamCatalogSlot?: TeamCatalogSlot | undefined;
  /**
   * **可以跑任务的运行时有哪些**，同样由宿主递进来（`topos-agent-runtime` D3）。
   *
   * 唯一真相是外部运行时那一档的配置，而那份配置住在提供它的插件里——页面不许引它
   * （CLAUDE.md 只认三条横向依赖，小队插件到运行时提供方这一条不在其中）。于是照 `preview.seam` 那条样板办：留一个位置，
   * 提供方由宿主传。
   *
   * **缺省一个都不接**：不给时那张运行时表只剩「Topos 内置」加已存档案里的远程，
   * 界面上那行说明会指向运行时那一档。**这是明确的降级，不是错误**——命令行宿主
   * 本来就没有这套端口。
   */
  readonly agentRuntimes?: readonly AgentRuntimeOption[] | undefined;
  /**
   * 「允许锁屏运行」此刻开着吗，以及怎么改它。**同一个偏好，与设置里那一行同一处真相**
   * （文案在 `shared/lib/keep-awake-copy.ts`，两个入口共用一份）。
   *
   * **不给写入口即这一格只读**：命令行与还没连上宿主的桌面端都落在那一档，而那时摆一个
   * 拨不动的开关仍然说得出「现在是开是关」，比整个不摆更有用。
   */
  readonly keepAwake?: boolean | undefined;
  readonly onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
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
  /**
   * `workbench` 页面自带顶部定位与二级导航，不再套普通管理页标题和内边距。
   *
   * **它不是"页边距可以自己定"的许可**：那一档仍取 `--space-page-inline`，只是由
   * 页面自己写那一行。这里从前还有一格 `flush`（宿主不出左右页边距、页面自己出
   * 另一档），其它页面吃它——结果同一个产品里并着两档页边距，用户在两页之间来回
   * 读到两条对不上的左边界。那一格已经收掉，裁决见 `tokens.css` 的
   * `--space-page-inline`。
   */
  readonly layout?: 'page' | 'workbench' | undefined;
  readonly Component: ComponentType<SurfaceProps>;
}
