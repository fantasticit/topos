/**
 * 子代理在**线上**的三类事件（协议次版本 9）：开始、状态变更、报告。
 *
 * ## 为什么协议层自己声明一份，而不引运行时的 `SubagentSpec` / `SubagentReport`
 *
 * 与次版本 8 的 `WorkItemView` 是同一条规矩，理由一字不差：协议子模块是**零运行时
 * 依赖**的（连 `node:*` 都禁），引运行时类型就等于把运行时的依赖树拖进浏览器侧；
 * 更要紧的是，运行时结构调整会当场变成一次线上破坏性变更。一份是运行时的真相，
 * 一份是线上的契约，刻意分开。
 *
 * ## 为什么是三类事件，而不是一个「子代理事件」带一个 `phase` 字段
 *
 * 合成一类，三种载荷就只能靠"哪些字段有值"去区分——而 JSON 里"字段没写"与
 * "字段被清空"是同一种形态。界面于是要先猜这一帧说的是哪件事，猜错的代价是
 * 把一份结论渲染成一次启动。三个判别值让这件事回到编译期：`switch` 的每一支
 * 拿到的都是形状确定的载荷。
 *
 * ## 为什么中间过程一条都不上线
 *
 * 子代理的全部意义是**上下文防火墙**——把「产生大量内容但结论很短」的工作隔离出去。
 * 把它内部的消息与工具事件搬进同一条帧流，等于在传输层把这堵墙拆了：
 *
 *  - 帧数随子代理的步数线性膨胀，而这些帧对父代理**按定义**没有意义（它看不到）；
 *  - 并发两个子代理时，「同一通道任一时刻至多有一个未结束的文本段」这条协议约定
 *    当场破掉——两个子代理各自在 `answer` 通道上写，接收方无从分段。
 *
 * 想看子代理内部的宿主，正确的做法是**按子代理自己的会话另开一条流**，而不是把
 * 两条流混进同一个 `runId` 的帧序列里。真要给宿主这个入口，加一个会话标识字段是
 * **次版本**就能做的事；本次不加，是因为现在没有消费者，而加字段是次版本、
 * 删字段是主版本——这份不对称意味着"先发最小的一份"永远比"先发全的一份"便宜。
 *
 * ## 与工作项事件（次版本 8）不是同一条线
 *
 * 运行时可以把子代理记在工作项树上（`assignee` 为子代理的那一项），但**协议不假定
 * 另一条线存在**：`WorkItemView.assignee` 是一个不透明分类字符串，看不出专家名、
 * 形态，也载不动一份报告；反过来，一个不装配工作项面的宿主照样要能渲染子代理。
 * 两个事件面各自自洽，谁都不依赖谁。
 */

/** 子代理标识。协议层不解释其结构，**不得从中解析出层级或名称**。 */
export type SubagentViewId = string;

/**
 * 形态是**闭集**，依据与 `WorkViewStatus` 那条一字不差：**消费者是否必须按它分支**。
 *
 * 可续形态要给出「追问」入口，一次性形态不给——认不出这个值，界面就渲染不出正确的
 * 交互面。这与 `expert`（不透明字符串）的处置不同：专家名至多决定一个标签，
 * 认不出照原样显示即可。
 *
 * **后记**：运行时那一侧的形态已经整个撤销，`continuable` 今天**没有生产者**——
 * 唯一的发送方（`@topos/plugin-subagent` 的 `suite.ts`）恒发 `one-shot`。撤销的论证见
 * `openspec/changes/topos-rich-preview-and-agent-conversations` 的「撤销」一节与
 * 那份 change 收口的「已知口子」。
 *
 * **闭集与字段都不动**，与 `UserMessageEvent.collaborationMessageId` 同一条裁决：
 * 协议 v1 只增不减，次版本 9 已经把这两样公示出去，而**盘上已经存在**带
 * `mode: 'continuable'` 的历史帧。从闭集里划掉一个值，等于让那些帧在新端上解析不过；
 * 把字段改成可选，等于让"没写"与"写了 one-shot"变成同一件事——而次版本 9 承诺的是
 * 它必然有值。这条后记是为了让下一个读到"没人发 continuable"的人知道那是裁决而不是
 * 遗漏：**真要收回，路径是抬主版本。**
 */
export const SUBAGENT_VIEW_MODES = ['one-shot', 'continuable'] as const;
export type SubagentViewMode = (typeof SUBAGENT_VIEW_MODES)[number];

/**
 * 状态同样是闭集：转圈 / 打勾 / 红叉 / 灰掉，四种渲染各不相同。
 *
 * `interrupted` 与 `failed` **必须分开**：被有权方叫停不是一次失败，把它们并成
 * 一个「没成功」，界面就会把用户自己按下的中断报成故障。
 */
export const SUBAGENT_VIEW_STATUSES = ['running', 'completed', 'failed', 'interrupted'] as const;
export type SubagentViewStatus = (typeof SUBAGENT_VIEW_STATUSES)[number];

/** 终态。报告按定义只在收尾时产生，因此它载不动 `running`。 */
export type SubagentTerminalStatus = Exclude<SubagentViewStatus, 'running'>;

/**
 * 三类事件共有的**定位信息**：我是谁、我挂在谁下面。
 *
 * 三帧都带它，理由与 `tool.finished` 重复携带 `kind` / `name` 一字不差：**断线续传后
 * 才接上来的消费者可能从未见过对应的开始事件**。区别只在于哪些字段值得重复——
 *
 *  - **定位信息重复**：它决定这一行**挂不挂得上树**，缺了就只能平铺或丢弃，
 *    而「层级可渲染」正是本次增补的核心断言；
 *  - **标签（任务）不重复**：缺了退化成显示一个标识，树的形状不受影响。
 *
 * **专家名后来在报告帧上开了一个可选格子（次版本 24），这条规矩没有被推翻。** 推动它的
 * 不是断线续传——上面那句话在那条路上照样成立；是**历史回放**：日志里根本没有
 * `subagent.started`（agent 事件跑完就散），`subagent.report` 是唯一投影得出一行子代理的
 * 会话事件，那一格不开，历史里那张卡永远说不出派的是谁。它仍然是可选的：谁都不许把它
 * 当成"必然有值"。
 *
 * 重复得起的另一半理由是频率：子代理事件一次运行下总共几条，与每次工具调用都发一条
 * 的 `tool.finished` 不在一个量级上。
 *
 * **层级只由 `parentId` 表达，帧里没有第二份「深度」。** 深度是父子链的导出量，
 * 两者同时上线就存在"对不上"的第三种状态，而没有任何一端有权裁决它——这与
 * 增量同步不做字段级补丁、不自建序号是同一条纪律：不制造需要仲裁的冗余。
 * 深度上限是运行时的强制，它被违反时的产物是一次**可读的拒绝**，不是一个要渲染的数。
 */
interface SubagentRef {
  readonly id: SubagentViewId;
  /**
   * 起它的那个子代理。**缺省即根子代理**——直接由本次运行的主代理起的那一层。
   *
   * 不为"根"另设一个值（`null` 或某个哨兵标识）：主代理没有子代理标识，硬造一个
   * 就等于让同一个状态有两种线上写法，消费者必须挑一种去比较，而"该跟哪一种比"
   * 这个问题没有正确答案。这与 `work.focus` 的「没有焦点只有一种写法」一字不差。
   */
  readonly parentId?: SubagentViewId;
}

/**
 * 一个子代理起来了。
 *
 * 新增本事件属**次版本**变更：老端把它当未知类型经 `$unknown` 逃生舱接住，
 * 降级成一行通用提示——回到增补之前「界面上没有子代理这一层」的状态，
 * 不改变任何既有判定。
 */
export interface SubagentStartedEvent extends SubagentRef {
  readonly type: 'subagent.started';
  /**
   * 专家名。**不透明字符串**，理由与 `ArtifactView.kind` 一字不差：取值集合归专家模块
   * 所有，协议照抄一份两边迟早漂移；而部署方多配一个专家时，枚举会让整条帧当场被拒。
   */
  readonly expert: string;
  readonly mode: SubagentViewMode;
  /**
   * 交给它的任务。**这是它唯一的输入**——它看不到父代理的历史，因此这一句也是
   * 界面唯一能说清"它在干什么"的依据。长文本由界面折叠，协议不替它截断。
   */
  readonly task: string;
}

/**
 * 子代理的状态变了。
 *
 * **带原因**：`failed` 与 `interrupted` 不给原因，界面只能显示"失败了"，
 * 而"为什么"恰恰是用户唯一想知道的。它是**给人读的一句话而不是枚举**——崩溃的异常、
 * 中断者给的话、预算耗尽，这三类没有共同的闭集，硬编一个枚举会把大多数情况挤进
 * `other`（`WorkBlockedView.kind` 选择不透明字符串是同一条理由）。要**程序分支**
 * 就读 `status`；要结构化错误码，那是一条 `error` 事件的事。
 */
export interface SubagentStatusEvent extends SubagentRef {
  readonly type: 'subagent.status';
  readonly status: SubagentViewStatus;
  /** 非正常收尾的原因。正常收尾时没有可说的，就不写。 */
  readonly reason?: string;
}

/**
 * 子代理交回了一份报告。
 *
 * **结论进帧，溢出留定位符**，两者都要：
 *
 *  - 只带定位符，界面为了显示一句结论就得先付一次取回往返——而"结论很短"本就是
 *    子代理成立的前提（输入输出比超过十比一才值得），为一段短文本付一次往返毫无回报；
 *  - 只带全文，一个跑歪了的子代理能把几十 KB 灌进事件流，而事件流是要落盘、要重放的。
 *
 * `locator` 与产物事件里的那个一样是**不透明定位符，不是地址**：协议一旦写进 URL，
 * 就同时假定了"存在 HTTP""授权已经做完""这个地址此刻有效"三件事，而事件是会被
 * 落进日志、隔天回放的。
 *
 * **报告带终态**：一份 `failed` 的报告是半成品，界面必须显示得和 `completed` 不一样。
 * 它不与 `subagent.status` 重复——那一帧回答"它怎么收的尾"，这一帧回答"它得出了什么"，
 * 而中途接入的消费者可能只拿到后者。
 */
export interface SubagentReportEvent extends SubagentRef {
  readonly type: 'subagent.report';
  readonly status: SubagentTerminalStatus;
  /**
   * 派它出去的那位专家。**不透明字符串**，与 `SubagentStartedEvent.expert` 同源同义
   * （协议次版本 24）。
   *
   * **为什么非要在这一帧上再开一格**：这是历史会话里**唯一**一条投影得出子代理行的
   * 事件。三个 `subagent.*` 都是 agent 事件、跑完就散，落进会话日志的只有一条
   * `subagent.report`（`session/types.ts` 上那个同名但不同物的类型，次版本 14 给它
   * 补过 `expert`）。这一格不开，`core/session/replay.ts` 就搬不出名字——一条历史里
   * 派过两位专家时，两张卡只能靠报告正文区分，而报告正文常常是一段包裹说明加结论。
   * 这条正是 `topos-subagent-dispatch-review` D7 当初记下的代价，本次把它收掉。
   *
   * **可选，且缺席就是缺席。** 两种来路都可能没有它：次版本 24 之前落盘的老日志里
   * 没有这个字段；派子代理时本来也可以不点专家（那时是通用子代理）。**消费者不许
   * 替它编一个默认值**——编出来的会被用户读成事实，而正确的降级是退到类别词
   * （界面既有的那条路）。投影层同样不许补（design §7「投影不得凭空拼接」）。
   */
  readonly expert?: string;
  /**
   * 结论正文。
   *
   * **它有两种来路，含义不一样，消费者必须当心。** 实时那一侧
   * （`@topos/plugin-subagent` 的 `suite.ts`）放的是**裸结论**；而历史会话的重放
   * 投影（`core/session/replay.ts`）放的是**含包裹说明的全文**——日志里那条
   * `subagent.report` 会话事件只落了一份 `text`，`session/types.ts` 明写那是"进模型
   * 上下文的全文"，没有第二份"只有结论"的正文；要剥包裹就只能解析它的格式，那是
   * 在猜，而猜错一次屏幕上那句话就不再是当初模型读到的那句。
   *
   * 分成两个字段要抬协议次版本，那是一次独立决定，不该夹在一条投影规则里。于是
   * 这条歧义**记在字段这一头**（从前只写在 `replay.ts` 里，而消费者不看那份文件）：
   * **不要把它当一句短结论摆到标题、摘要一类的位置上**。那种消费者已经踩过一次
   * ——历史卡片的摘要行原样摆出了包裹说明，连同里面那个不透明的子代理标识。
   */
  readonly summary: string;
  /** 完整产出的不透明定位符；没发生过溢出就不写（空串会被读成"有个空产出"）。 */
  readonly locator?: string;
}

/** 三类子代理事件的联合。层级判定等公共处置对它们一视同仁。 */
export type SubagentEvent = SubagentStartedEvent | SubagentStatusEvent | SubagentReportEvent;

/** 可缺省的字段：没有值就**不写这个键**，而不是写一个 `undefined`（见 `SubagentRef`）。 */
function optional<K extends string, T>(key: K, value: T | undefined): Partial<Record<K, T>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, T>);
}

export interface SubagentStartedInput {
  readonly id: SubagentViewId;
  readonly parentId?: SubagentViewId | undefined;
  readonly expert: string;
  readonly mode: SubagentViewMode;
  readonly task: string;
}

export function subagentStartedEvent(input: SubagentStartedInput): SubagentStartedEvent {
  return {
    type: 'subagent.started',
    id: input.id,
    ...optional('parentId', input.parentId),
    expert: input.expert,
    mode: input.mode,
    task: input.task,
  };
}

export interface SubagentStatusInput {
  readonly id: SubagentViewId;
  readonly parentId?: SubagentViewId | undefined;
  readonly status: SubagentViewStatus;
  readonly reason?: string | undefined;
}

export function subagentStatusEvent(input: SubagentStatusInput): SubagentStatusEvent {
  return {
    type: 'subagent.status',
    id: input.id,
    ...optional('parentId', input.parentId),
    status: input.status,
    ...optional('reason', input.reason),
  };
}

export interface SubagentReportInput {
  readonly id: SubagentViewId;
  readonly parentId?: SubagentViewId | undefined;
  readonly status: SubagentTerminalStatus;
  readonly expert?: string | undefined;
  readonly summary: string;
  readonly locator?: string | undefined;
}

export function subagentReportEvent(input: SubagentReportInput): SubagentReportEvent {
  return {
    type: 'subagent.report',
    id: input.id,
    ...optional('parentId', input.parentId),
    status: input.status,
    // 没点专家（通用子代理）就**不写这个键**：空串会被下游读成"有个没有名字的专家"，
    // 而那与「没有记录」是两件事——后者该退到类别词，前者会画出一张空标题的卡。
    ...optional('expert', input.expert),
    summary: input.summary,
    ...optional('locator', input.locator),
  };
}

/**
 * 是不是一个根子代理（直接由本次运行的主代理起的）。
 *
 * 判据只有一条——**没有父标识**。做成共享函数而不是让每个宿主自己写一遍
 * `parentId === undefined`，是因为"根怎么表达"是**线上契约的一部分**：
 * 各写一遍，迟早有人顺手把 `parentId === ''` 或 `parentId === id` 也算进来。
 */
export function isRootSubagent(event: SubagentEvent): boolean {
  return event.parentId === undefined;
}
