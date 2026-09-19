import type { ComponentType, ReactNode } from 'react';
import type { HostBridge } from './rpc.js';
import type { ListedWorkspace } from './platform/host/contracts/workspace-listings.js';
import type { ListedModel } from './platform/host/contracts/model-listings.js';
import type { LaunchpadAsset } from './features/skill-catalog/model/launchpad-asset.js';
import type { SummonCard } from './features/skill-catalog/model/summon-catalog.js';
import type { ConnectorPort } from './features/connectors/model/index.js';
import type { SummonRef } from '@topos/core/protocol';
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
 * （`@topos/plugin-team`）手里的也正是这三栏。要一整张卡的话，页面就得为了判一个
 * 布尔值去认识宿主那份清单的全部形状。
 */
export interface TeamCatalogEntry {
  readonly id: string;
  readonly source: 'package' | 'team-md';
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
  readonly editActionOf?: ((team: TeamCatalogEntry) => (() => void) | undefined) | undefined;
  /**
   * 页面在这一屏上改过几次小队。**变了就该重新取一次目录**——宿主那份清单没有推送，
   * 不看这一格的话，用户刚建完一支小队、回到目录里找不到它。
   */
  readonly revision: number;
}

export type TeamCatalogSlot = (props: TeamCatalogSlotProps) => ReactNode;

/**
 * **一个可以跑任务的运行时**，由宿主从「Agent 运行时」那一档的配置里读出来。
 *
 * 创建 Agent 时那张运行时表直接吃它（`topos-agent-runtime` D3）。从前那张表是
 * 「智能体」页自己扫一遍本机扫出来的，于是用户在运行时那一档配好的程序路径与模型，
 * 创建 Agent 时**用不上**——两边各扫一次、各存一份，而屏幕上没有一处说得出哪份作数。
 *
 * **写成结构类型，只摆列一张候选表用得上的那几栏**（与 `TeamCatalogEntry` 同一形态）：
 * 页面不必为此去认识 `@topos/plugin-external-agent` 的全部形状，那会把一条 CLAUDE.md
 * 不认的横向依赖引进来。**组合是组合根的事**——填这一格的是宿主。
 *
 * `provider` 刻意是开放的字符串：**词表的主人是插件那一侧**，一个比界面新的宿主可以
 * 送来这里还不认识的一家，由页面按自己那份 `LOCAL_AGENT_PROVIDERS` 决定收不收。
 */
export interface AgentRuntimeOption {
  /** 运行时档案的标识（`topos.external-agent` 那份配置里的 `id`）。 */
  readonly id: string;
  /** 给人读的名字，例如「Claude Code」。 */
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
  readonly connectors: ConnectorPort | undefined;
  readonly capabilities: readonly CapabilityRow[];
  readonly sessions?: readonly SurfaceSession[] | undefined;
  readonly currentSessionId?: string | undefined;
  /**
   * **一块由宿主渲染、由页面摆位置的配置面。**
   *
   * 今天唯一的消费者是「智能体」页的「外部 Agent」那一档：那套配置面住在宿主里
   * （`external.*` 端口在那儿），而页面是插件的——插件不许反向引用宿主。样板取自
   * `preview.seam`：**缺省一个都不接**，不接的结果是页面上明确的降级，不是错误。
   */
  readonly externalAgentsSlot?: ReactNode | undefined;
  /**
   * **已安装的 Agent 目录**（召唤得动的那些），同样由宿主渲染。
   *
   * 它读的是 `summon.list`，而那套端口住在宿主这一侧。**不给即那一节整个不出现**，
   * 页面上仍有「本工作区的 Agent」一节——不是一片空白，也不是一处错误。
   */
  readonly agentCatalogSlot?: ReactNode | undefined;
  /**
   * **已安装的 Agent 小队目录**，与上面那一格同源同样式（卡片网格 + 详情弹窗）。
   *
   * **它是一个渲染函数，不是一个 `ReactNode`**，而那正是它与 `agentCatalogSlot` 的
   * 全部区别：Agent 那一档上宿主要的东西宿主自己全有（卡、召唤、删除），小队这一档
   * 多两件只有页面知道的——**编辑动作住在页面里**（读回原配置 → 组建表单），
   * **「目录该刷新了」也只有页面知道**（刚在那一屏上存了一支）。`ReactNode` 是一次
   * 求值的结果，递不回这两样。
   *
   * **不给即那一屏退回一行一条的列表**（`preview.seam` 那条样板：缺省一个都不接，
   * 不接是明确的降级而不是错误）。命令行宿主本来就没有 `summon.list`。
   */
  readonly teamCatalogSlot?: TeamCatalogSlot | undefined;
  /**
   * **可以跑任务的运行时有哪些**，同样由宿主递进来（`topos-agent-runtime` D3）。
   *
   * 唯一真相是「Agent 运行时」那一档的配置，而那份配置住在
   * `@topos/plugin-external-agent` 里——页面不许引它（CLAUDE.md 只认三条横向依赖，
   * `team → external-agent` 不在其中）。于是照 `preview.seam` 那条样板办：留一个位置，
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
  /**
   * **贴边**：宿主不再给这一屏左右两侧的页边距，由页面自己出内边距。
   *
   * 那圈页边距（`--space-page-inline`，最宽 56px）是给**正文阅读**留的栏宽。一屏若是
   * 自带分栏的工作台——分隔线、目录树、阅读区各有各的内边距——外面再套一圈，
   * 得到的是"框里又一个框"：分隔线两头悬空，而阅读区反倒更窄。
   *
   * 它与 `layout: 'workbench'` 是两件事：那一档连顶上那条工作栏一起撤掉；
   * 这一档只收横向那两段内边距，标题仍由工作栏出，并跟着一起贴边，两者保持对齐。
   */
  readonly flush?: boolean | undefined;
  readonly Component: ComponentType<SurfaceProps>;
}
