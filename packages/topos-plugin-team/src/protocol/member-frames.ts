/**
 * 团队成员在**线上**的帧：开始、状态变更、报告、进度（硬切 C6-1 起由本插件拥有）。
 *
 * 线上类型一律走插件命名空间 `plugin.<pluginKey>.<local>`（contract `pluginEventType`，design §23.3）：
 * core 不认识它们，解码器按 `$unknown` 逃生舱原样转发，owner 由平台从类型里解析。本文件只依赖
 * `@topos/plugin-contract` 的纯函数，浏览器侧（`@topos/plugin-team/browser`）可直接引用。
 *
 * 成员是一个以 `role: 'member'` 身份跑起来的 agent——自己的会话日志、按它的专家
 * 白名单裁出来的工具面。它跑起来之后界面上必须看得见，否则它就是个黑盒：用户只看到
 * 一条工作项自己变了颜色。这三类事件回答的就是界面必须回答的三个问题——
 * **谁在干**（成员名 + 专家）、**干什么**（任务 + 挂在哪一项上）、**回来没有**（状态 + 结论）。
 *
 * ## 为什么协议层自己声明一份，而不引运行时的 `TeamMember` / `BlackboardEntry`
 *
 * 与工作项线上形状、次版本 9 的子代理三件套同一条规矩，理由一字不差：
 * 协议子模块是**零运行时依赖**的（连 `node:*` 都禁），引运行时类型等于把运行时的
 * 依赖树拖进浏览器侧；更要紧的是，运行时结构调整会当场变成一次线上破坏性变更。
 * 一份是运行时的真相，一份是线上的契约，刻意分开。
 *
 * ## 为什么另开一个文件，而不是塞进 `events.ts`
 *
 * 这是一个**独立的契约单元**，
 * 它自己的形状连同下面这几条裁决的正文塞进 `events.ts`，会把那个"发生了什么"的
 * 清单文件推向行数上限，而两者本就不是一回事。`events.ts` 只负责把它接进
 * `KnownAgentEvent` 与已知类型全集。
 *
 * ## 为什么是三类事件，而不是一个「成员事件」带一个 `phase` 字段
 *
 * 与子代理那三类同一条理由：合成一类，三种载荷就只能靠"哪些字段有值"去区分，
 * 而 JSON 里"字段没写"与"字段被清空"是同一种形态。界面于是要先猜这一帧说的是哪件事，
 * 猜错的代价是把一份结论渲染成一次启动。三个判别值让这件事回到编译期。
 *
 * ## 为什么中间过程一条都不上线
 *
 * 上下文防火墙那条裁决在成员这一侧**照样成立，而且更硬**：
 *
 *  - 成员有**自己的会话日志**，父会话的历史里没有它的中间过程。把它的消息与工具事件
 *    搬进父运行的帧流，等于在传输层把这堵墙拆了；更糟的是那条帧流在父会话的日志里
 *    找不到对应的事实，「模型可见即已记录」这条骨架会被它反过来证伪。
 *  - **成员天生是并发的**：团长在一个标了 `parallelChildren` 的父项下同时派活，
 *    于是同一时刻有多个成员在跑。「同一通道任一时刻至多有一个未结束的文本段」
 *    这条协议约定当场破掉——两个成员各自在 `answer` 通道上写，接收方无从分段。
 *    子代理那边是"并发两个就破"，成员这边并发是**常态**，不是特例。
 *
 * 想看成员内部的宿主，正确的做法与子代理一字不差：**按成员自己的会话另开一条流**，
 * 而不是把两条流混进同一个 `runId` 的帧序列里。
 *
 * ## 与「结论走黑板」不冲突
 *
 * 成员的结论经黑板交给团长，不进父代理的收件箱（那条通道是父子直连，与"成员之间
 * 直接对话"只差一个名字）。`member.report` **不是第二条投递通道**：黑板的消费者是
 * 团长与其他成员（模型），本事件的消费者是界面（人）。缺了后者，用户看到的仍然只是
 * 一条工作项变了颜色。两者也不需要互相对账——黑板上那条记录的键（`by` 是成员名、
 * `topic` 是工作项标识）恰好就是本事件每一帧都带着的那两个字段，界面拿一帧报告
 * 就取得到它，因此这里**不需要**再加一个"黑板记录标识"。
 */

import {
  UNKNOWN_EVENT_TYPE,
  unknownAgentEvent,
  type UnknownAgentEvent,
} from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

/** 本插件的包名（与 `runtime.ts` 的 `TEAM_PLUGIN_ID` 同值；此处单列是为了不把运行时拖进浏览器侧）。 */
const OWNER = '@topos/plugin-team';

export const MEMBER_STARTED_FRAME = pluginEventType(OWNER, 'member-started');
export const MEMBER_STATUS_FRAME = pluginEventType(OWNER, 'member-status');
export const MEMBER_REPORT_FRAME = pluginEventType(OWNER, 'member-report');
export const MEMBER_PROGRESS_FRAME = pluginEventType(OWNER, 'member-progress');

/** 成员收场后把团长叫醒的那条会话事件（`events.ts`）。 */
export const MEMBER_WAKEUP_EVENT = pluginEventType(OWNER, 'member-wakeup');

/** 本插件写出的全部成员帧类型（父运行帧流，不落父日志）。 */
export const MEMBER_FRAME_TYPES: readonly string[] = Object.freeze([
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
  MEMBER_REPORT_FRAME,
  MEMBER_PROGRESS_FRAME,
]);

/** 成员名。团内唯一，界面上的"谁在干"就是它。协议层不解释其结构。 */
export type MemberViewName = string;

/** 工作项标识。**不透明**，不得从中解析出层级、序号或时间。 */
export type MemberWorkItemViewId = string;

/**
 * 状态是**闭集**：转圈 / 打勾 / 红叉 / 灰掉，
 * 四种渲染各不相同，认不出这个值就渲染不出正确的那一种。
 *
 * `interrupted` 与 `failed` **必须分开**：被团长撤回不是一次失败，把它们并成一个
 * 「没成功」，界面就会把一次编排决定报成故障。
 *
 * **这是成员自己的闭集**，不与别的执行者共用常量：成员这一侧真实存在别处没有的候选状态
 * （卡在写锁上——写冲突靠隔离而非纪律，串行化那条路上成员是会等的），共用一个常量意味着
 * 那次增补会顺带改掉别人的线上契约，而两者没有任何理由必须一起变。
 */
export const MEMBER_VIEW_STATUSES = ['running', 'completed', 'failed', 'interrupted'] as const;
export type MemberViewStatus = (typeof MEMBER_VIEW_STATUSES)[number];

/** 终态。报告按定义只在收尾时产生，因此它载不动 `running`。 */
export type MemberTerminalStatus = Exclude<MemberViewStatus, 'running'>;

/**
 * 一次成员执行实际采用的运行环境。
 *
 * 这里只记录用户判断执行来源所需的最小事实，不记录命令路径、远程地址或凭据名称。
 * `provider` 保持不透明字符串：新增本机 Agent 产品不应迫使协议再升一次版本。
 */
export type MemberExecutionRuntime =
  | { readonly kind: 'topos' }
  | { readonly kind: 'local-cli'; readonly provider: string }
  | { readonly kind: 'a2a' };

/**
 * 三类事件共有的**定位信息**：谁在干、这活挂在哪一项上。
 *
 * 三帧都带它：**断线续传后才接上来的消费者可能从未
 * 见过对应的开始事件**。区别只在于哪些字段值得重复——
 *
 *  - **定位信息重复**：它决定这一行**挂不挂得上工作项树**，缺了就只能平铺或丢弃，
 *    而「成员挂得上它那一项」正是本次增补的核心断言；
 *  - **标签（专家名、任务）不重复**：缺了退化成少显示一行说明，位置不受影响。
 *
 * 重复得起的理由是频率：成员事件一次运行下总共几条，与每次工具调用都发一条的
 * `tool.finished` 不在一个量级上。
 *
 * **没有第三个"执行体标识"。** 子代理是匿名实例，除了一个不透明 `id` 无从指认；
 * 成员不是——它是配置里一个具名条目，而它跑起来的**唯一**理由是某一项工作被指派给了它
 * （`assignee.kind === 'member'` 的项进入进行中）。于是 `member` + `workItemId` 本身
 * 就是这次执行的键。再加一个不透明标识不会多出任何信息，只会多出一种「标识与这两个
 * 字段对不上」、且没有任何一端有权裁决的状态——与子代理「帧里没有第二份深度」是
 * 同一条纪律：**不制造需要仲裁的冗余**。
 *
 * **也没有父成员标识。** 成员这一层是平的：成员身份下不装派生执行的工具，
 * 成员之间也不互相起对方。层级本来就长在工作项树上，帧里再带一份就是第二份
 * 可能对不上的关系。
 *
 * **不带团队名。** 一次会话至多带一个团队（团队是会话级状态），每帧重复一个常量
 * 既不改变这一行挂哪儿，也回答不了界面必须回答的任何一个问题。
 */
interface MemberRef {
  readonly member: MemberViewName;
  /**
   * 这次执行对应的那一项。**必填**——缺了它这一行只能平铺在某个角落里，
   * 而用户看到的仍然是"一条工作项自己变了颜色"，等于这次增补白做。
   */
  readonly workItemId: MemberWorkItemViewId;
}

/**
 * 一个成员起来了。
 *
 * **没有 `mode`。** 形态字段当初是为「追问」入口立的（那套运行干预此后整个撤销）；
 * 成员的结论走黑板、团长不与它直连，那个入口在这一侧从一开始就不存在，凭空加一个枚举
 * 只会让界面去渲染一个按不动的按钮。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型经 `$unknown` 逃生舱接住，
 * 降级成一行通用提示——回到增补之前「界面上看不见成员，只看到一条工作项变了颜色」
 * 的状态，不改变任何既有判定。
 */
export interface MemberStartedEvent extends MemberRef {
  readonly type: typeof MEMBER_STARTED_FRAME;
  /**
   * 它的专家。**不透明字符串**：
   * 取值集合归专家模块所有，协议照抄一份两边迟早漂移；而部署方多配一个专家时，
   * 枚举会让整条帧当场被拒。
   *
   * 它与 `member` **两个都要**：成员名说的是"团里的哪个位置"（同一个专家可以出现在
   * 两个位置上），专家说的是"这个位置上用的是谁的本事"。只留一个，界面要么显示
   * 一个看不出能力的代号，要么把两个同专家的成员画成同一行。
   */
  readonly expert: string;
  /**
   * 交给它的任务。**这是它唯一的输入**——它有自己的会话日志，看不到团长的历史，
   * 因此这一句也是界面唯一能说清"它在干什么"的依据。长文本由界面折叠，协议不截断。
   */
  readonly task: string;
  /** 这次运行实际采用的执行环境；旧事件中缺席时消费者不得猜测。 */
  readonly execution?: MemberExecutionRuntime;
  /** 本机执行时它在哪个目录里干活；不在本机即缺席。 */
  readonly project?: string;
}

/**
 * 成员的状态变了。
 *
 * **带原因**：`failed` 与 `interrupted`
 * 不给原因，界面只能显示"失败了"，而"为什么"恰恰是用户唯一想知道的。它是**给人读的
 * 一句话而不是枚举**——崩溃的异常、团长撤回时给的话、预算耗尽、写锁一直没等到，
 * 这几类没有共同的闭集，硬编一个枚举会把大多数情况挤进 `other`。要**程序分支**
 * 就读 `status`；要结构化错误码，那是一条 `error` 事件的事。
 */
export interface MemberStatusEvent extends MemberRef {
  readonly type: typeof MEMBER_STATUS_FRAME;
  readonly status: MemberViewStatus;
  /** 非正常收尾的原因。正常收尾时没有可说的，就不写。 */
  readonly reason?: string;
}

/**
 * 成员交回了一份结论。
 *
 * **结论进帧，溢出留定位符**，两者都要：
 *
 *  - 只带定位符，界面为了显示一句结论就得先付一次取回往返；
 *  - 只带全文，一个跑歪了的成员能把几十 KB 灌进事件流，而事件流是要落盘、要重放的。
 *
 * `locator` 是**不透明定位符，不是地址**：协议一旦写进 URL，就同时假定了「存在 HTTP」
 * 「授权已经做完」「这个地址此刻有效」三件事，而事件是会被落进日志、隔天回放的。
 *
 * **报告带终态**：一份 `failed` 的报告是半成品，界面必须显示得和 `completed` 不一样
 * ——成员失败时留一片空白是最坏的形态。它不与 `member.status` 重复：那一帧回答
 * "它怎么收的尾"，这一帧回答"它得出了什么"，而中途接入的消费者可能只拿到后者。
 */
export interface MemberReportEvent extends MemberRef {
  readonly type: typeof MEMBER_REPORT_FRAME;
  readonly status: MemberTerminalStatus;
  /** 结论正文。 */
  readonly summary: string;
  /** 完整产出的不透明定位符；没发生过溢出就不写（空串会被读成"有个空产出"）。 */
  readonly locator?: string;
}

/**
 * 成员**还在跑的时候**报一句它此刻在做什么。
 *
 * ## 它与「中间过程一条都不上线」不冲突
 *
 * 那条裁决（`plugin-team` 的 `member.ts` 文件头）禁的是**把成员的 `message.delta`
 * 搬上父运行的帧流**——理由是通道语义（「同一通道任一时刻至多一个未结束文本段」，
 * 而成员并发是常态）与路由（结论只走黑板，不开父子直连）。这一帧两条都不碰：
 *
 *  - 它**不进团长的上下文**，也不进黑板；只发给界面。
 *  - 它是**一句自成一体的短句**，不是未结束的文本段——没有"续上一帧"这回事，
 *    后一帧整个替换前一帧。
 *
 * 要修的是另一件事：一位跑在本机 `claude -p` 上的成员可以跑三十分钟，而这段时间里
 * 用户屏幕上只有一条绕着卡片跑的光带。**"看不见它在干活"与"它没干活"在屏幕上
 * 不可分辨**，而这两件事的下一步完全不同。
 *
 * ## 为什么是一句话而不是结构化的工具调用
 *
 * 外部 Agent 的过程是**它自己的**：`claude --output-format stream-json` 与
 * `codex --json` 的事件形状彼此不同，往后每接一个 CLI 就多一种。协议照抄任何一家的
 * 形状都会在下一家那里碎掉；而"此刻在做什么"翻成一句人话，是所有 CLI 都给得出的
 * 最小公共面。要完整过程的人看那个进程自己的日志。
 *
 * 新增本事件属**次版本**变更：老端经 `$unknown` 逃生舱接住并忽略，回到"只有一条光带"
 * 的旧形态，不改变任何既有判定。
 */
export interface MemberProgressEvent extends MemberRef {
  readonly type: typeof MEMBER_PROGRESS_FRAME;
  /**
   * 此刻在做什么，**一句给人读的话**。
   *
   * 不是日志行、不是命令原文：那两样都可能很长、可能含路径与凭据，而这一帧是发给
   * 界面直接摆出来的。产生它的一侧负责翻成人话并控制长度。
   */
  readonly note: string;
}

/** 四类成员事件的联合。挂位置等公共处置对它们一视同仁。 */
export type MemberEvent =
  MemberStartedEvent | MemberStatusEvent | MemberReportEvent | MemberProgressEvent;

/**
 * 可缺省的字段：没有值就**不写这个键**，而不是写一个 `undefined`。
 *
 * **刻意各留一份**：把它抬成共享导出，等于让一个纯内部的三行工具函数变成 `@topos/core/protocol` 公开面上的一员，而公开面只能加
 * 不能减（删导出是主版本级的破坏）。三行的重复比那笔账便宜。
 */
function optional<K extends string, T>(key: K, value: T | undefined): Partial<Record<K, T>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, T>);
}

export interface MemberStartedInput {
  readonly member: MemberViewName;
  readonly workItemId: MemberWorkItemViewId;
  readonly expert: string;
  readonly task: string;
  readonly execution?: MemberExecutionRuntime | undefined;
  readonly project?: string | undefined;
}

export function memberStartedEvent(input: MemberStartedInput): MemberStartedEvent {
  return {
    type: MEMBER_STARTED_FRAME,
    member: input.member,
    workItemId: input.workItemId,
    expert: input.expert,
    task: input.task,
    ...optional('execution', input.execution),
    ...optional('project', input.project),
  };
}

export interface MemberStatusInput {
  readonly member: MemberViewName;
  readonly workItemId: MemberWorkItemViewId;
  readonly status: MemberViewStatus;
  readonly reason?: string | undefined;
}

export function memberStatusEvent(input: MemberStatusInput): MemberStatusEvent {
  return {
    type: MEMBER_STATUS_FRAME,
    member: input.member,
    workItemId: input.workItemId,
    status: input.status,
    ...optional('reason', input.reason),
  };
}

export interface MemberProgressInput {
  readonly member: MemberViewName;
  readonly workItemId: MemberWorkItemViewId;
  readonly note: string;
}

export function memberProgressEvent(input: MemberProgressInput): MemberProgressEvent {
  return {
    type: MEMBER_PROGRESS_FRAME,
    member: input.member,
    workItemId: input.workItemId,
    note: input.note,
  };
}

export interface MemberReportInput {
  readonly member: MemberViewName;
  readonly workItemId: MemberWorkItemViewId;
  readonly status: MemberTerminalStatus;
  readonly summary: string;
  readonly locator?: string | undefined;
}

export function memberReportEvent(input: MemberReportInput): MemberReportEvent {
  return {
    type: MEMBER_REPORT_FRAME,
    member: input.member,
    workItemId: input.workItemId,
    status: input.status,
    summary: input.summary,
    ...optional('locator', input.locator),
  };
}

/** 帧出口：成员帧按逃生舱形状交给父运行的事件出口（core 不认识它们，原样转发）。 */
export function memberFrameOf(event: MemberEvent): UnknownAgentEvent {
  return unknownAgentEvent(event.type, event);
}

/**
 * 读端：一条 `$unknown` 帧若是本插件的成员帧，交出它的载荷（带 `type`）；否则 `undefined`。
 * 只认类型，载荷字段由调用方按自己的需要防御性读取。
 */
export function memberFramePayloadOf(
  event: { readonly type: string } & Readonly<Record<string, unknown>>,
): ({ readonly type: string } & Readonly<Record<string, unknown>>) | undefined {
  if (event.type !== UNKNOWN_EVENT_TYPE || typeof event.unknownType !== 'string') {
    return undefined;
  }
  if (!MEMBER_FRAME_TYPES.includes(event.unknownType)) {
    return undefined;
  }
  const payload = event.payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? { ...(payload as Record<string, unknown>), type: event.unknownType }
    : undefined;
}
