/**
 * 工作项在**线上**的形状，以及同步它所需的两个事件。
 *
 * ## 住在 owner 里（硬切 C4，design §23.3）
 *
 * 这份契约此前住在 `@topos/core/protocol`，事件类型是内核认识的 `work.delta` / `work.focus`。
 * 硬切之后它归工作项插件自己：事件改走插件命名空间（`plugin.<pluginKey>.delta|focus`，
 * 见 `./events.ts`），内核把它们当作不认识的扩展帧原样转发。本目录是**浏览器安全的窄入口**
 * （`@topos/plugin-work/wire`）：除了 `@topos/plugin-contract` 的纯函数，一行别的 import 都没有，
 * 由 `test/wire/entry.test.ts` 守着。
 *
 * ## 为什么线上自己声明一份工作项，而不引运行时的 `WorkItem`
 *
 * 两者是**两份刻意分开的契约**：`../types.ts` 是运行时的真相（含持久化定位符、
 * 参与过的会话、并行标记这些只有运行时用得上的账），这里是**线上的形状**——
 * 只留呈现与定位需要的东西。合成一份的代价不是抽象洁癖：线上这一半要被界面引用，
 * 引运行时类型就等于把运行时的依赖树（`node:*`）拖进浏览器侧；更要紧的是，
 * 运行时结构调整会当场变成一次**线上破坏性变更**。
 *
 * ## 为什么同步必须是增量的
 *
 * 一棵树几十上百项，而一步通常只动一项。全量重发是一笔**按步数计**的固定开销，
 * 且随树的规模线性放大——它不是"多几个字节"，是每一步都要付一遍的钱。
 *
 * ## 增量的三类变动为什么是三类而不是两类
 *
 * 新增与变更合成一个 `upsert` 看着更省事，但那样**失步就不可检出了**：收到一条
 * 针对手里没有的项的变更、或针对已有项的新增，本身就是"我这份已经过期"的证据。
 * 合并之后这两种情况都退化成一次静默 upsert，两端的差异从此永远查不出来。
 *
 * ## 增量的粒度是项，不是字段
 *
 * 字段级的补丁能再省几十字节，但 JSON 里"字段缺省"与"字段被清空"是同一种形态，
 * 于是每个可选字段都要一套三态处理（没提 / 设成新值 / 清掉），而受阻原因恰恰是
 * 一个必须能被清掉的字段。真正贵的那笔开销（整棵树 × 每一步）在项级增量这里就已经
 * 消掉了，再往下换来的是一整类歧义。
 */

import { WORK_DELTA_EVENT, WORK_FOCUS_EVENT } from './events.js';

/** 工作项标识。协议层不解释其结构。 */
export type WorkItemId = string;

/**
 * 状态是**闭集**，与运行时的那份刻意保持一致。
 *
 * 它与 `assignee` 的处置不同（后者是不透明字符串），依据是这条：**消费者是否必须按它分支**。
 * 状态决定一整行怎么渲染（完成划掉、受阻高亮、进行中转圈），认不出就没法渲染；
 * 执行者至多决定一个图标，认不出显示个通用图标即可——那正是插件事件里的粗分类字段
 * 选择不透明字符串的同一条理由。
 */
export const WORK_VIEW_STATUSES = [
  'pending',
  'in_progress',
  'blocked',
  'done',
  'failed',
  'cancelled',
] as const;
export type WorkViewStatus = (typeof WORK_VIEW_STATUSES)[number];

/** 作用域决定界面把它归到"本次会话"还是"跨会话"，因此必须上线。 */
export const WORK_VIEW_SCOPES = ['session', 'workspace'] as const;
export type WorkViewScope = (typeof WORK_VIEW_SCOPES)[number];

/** 执行者展示身份的线上形状：不透明引用 + 可直接显示的名字，两格都非空才上线。 */
export interface WorkPerformerView {
  readonly ref: string;
  readonly label: string;
}

/**
 * 受阻的呈现形态。**扁平且只有两个字段**：卡在什么上（`kind`），以及一个可定位的标识。
 *
 * 自动恢复是运行时的事——它手里有结构化的受阻原因全貌。线上这一份只回答界面要问的
 * 那句话："它为什么停着，我该去看哪个东西"。因此新增一种受阻类别不需要新的线上形状。
 */
export interface WorkBlockedView {
  /** 不透明分类（运行时的 `awaiting-user` / `awaiting-dependency` …）。 */
  readonly kind: string;
  /** 可定位的标识：审批单号、被依赖的工作项、配额资源名。没有就不写。 */
  readonly ref?: string;
}

/**
 * 可被豁免的硬约束。**封闭枚举**，与运行时的那份逐字相同（协议次版本 10、17）。
 *
 * 它与 `assignee`、`WorkBlockedView.kind` 那种不透明字符串的处置刻意相反，依据仍是
 * 那条老判据——**消费者是否必须按它分支**：
 *
 *  - `required` 被豁免说的是"这一步本来必经，被有理由地跳过了"，痕迹落在这一项自己那行；
 *  - `open-children` 被豁免说的是"它的子项没了结就收尾了"，痕迹指向的是它的整棵子树；
 *  - `awaiting-dependency` 被豁免说的是"它作为前置不再挡着后继了"，痕迹指向的是
 *    **依赖它的那些项**（次版本 17）。
 *
 * 三句话的呈现位置根本不同，认不出这个值就渲染不出正确的那一句。
 *
 * 闭集在这里还额外承担一件事：**封闭性本就是这条机制的护栏**（连同理由必填、
 * 不改写原字段、必须对用户可见，四条一起才挡得住豁免变成万能后门）。产物分类那种
 * 取值集合归对方所有、会随部署长出新值，而这三条取值是**裁决出来的**——多一条就是
 * 又一次裁决，理应再走一次协议增补。
 *
 * 但闭集**只是编译期的承诺，不是拒帧的依据**：解码器对它不做任何校验（见
 * `test/wire/work-waiver.test.ts`），否则"次版本不同则接受"当场作废。
 */
export const WORK_VIEW_WAIVED_CONSTRAINTS = [
  'required',
  'open-children',
  'awaiting-dependency',
] as const;
export type WorkViewWaivedConstraint = (typeof WORK_VIEW_WAIVED_CONSTRAINTS)[number];

/**
 * 一次豁免在线上的形状。**只有两个字段。**
 *
 * ## 为什么理由必须上线
 *
 * 豁免是一次解除硬约束的具名决定，不是一次字段更新——`waive` 单独成一种操作正是
 * 为此。四条纪律里前三条落在运行时，**「必须对用户可见」这条只能落在协议上**：
 * 只落盘不呈现等于没留痕。而只说"这一项的某条约束被豁免了"、不说为什么，用户没有
 * 第二条通道能问出来（工作项面上只有增量帧，没有"取详情"的请求类型），
 * 于是"理由必填"这条纪律在线上就等于蒸发。这与 `subagent.status` 必须带 `reason`
 * 的论证一字不差：不给原因，界面只能显示"失败了"，而那恰恰是用户唯一想知道的。
 *
 * 代价如实记在这里：理由是**人写的自由文本**，长度不受协议约束（协议不替它截断，
 * 与 `SubagentStartedEvent.task` 一致），而增量的粒度是项不是字段，于是这段文本会随
 * **该项此后的每一次变更**重发一遍。换来的是与 `tool.finished` 重复携带 `kind` /
 * `name` 同一条性质：断线续传后才接上来的消费者只看得到后面的帧，不重发，
 * 这一行就再也显示不出"这里有过一次豁免"。付得起的另一半理由是频率——
 * 豁免是罕见事件，一棵树里通常零到一两条，它不是每项都要付的固定开销。
 *
 * **不带时间戳**：整个 `WorkItemView` 一个时间字段都没有，单给豁免配一个，
 * "这一项什么时候被改的"就只剩半份答案；先后关系本就写在事件流的顺序里。
 */
export interface WorkWaiverView {
  readonly constraint: WorkViewWaivedConstraint;
  /** 为什么这条约束在这一项上可以不作数。运行时保证非空，协议层不校验。 */
  readonly reason: string;
}

/**
 * 工作项的线上形状。字段是**逐个挑**进来的，不是把运行时对象整体转发。
 *
 * 刻意不上线的三类：
 *  - **产出定位符与参与过的会话**：那是运行时与资料库的账，界面用不上；
 *  - **并行标记 / 必经 / 需审批**：本阶段没有生产者，而**加字段是次版本、删字段是主版本**，
 *    这份不对称意味着"先发最小的一份"永远比"先发全的一份"便宜；
 *  - **执行者的参数**（作业的命令行）：线上只需要"谁在干"，"用什么参数干"属于运行时。
 */
export interface WorkItemView {
  readonly id: WorkItemId;
  /** 挂在谁下面。根项不写。 */
  readonly parentId?: WorkItemId;
  readonly title: string;
  /** 补充说明。长文本，界面通常折叠。 */
  readonly detail?: string;
  readonly status: WorkViewStatus;
  readonly scope: WorkViewScope;
  /** 不透明的执行者分类（`self` / `job` / `subagent` / `member` / `user`）。 */
  readonly assignee: string;
  /**
   * 执行者的**实例身份**：这一项具体派给了哪一位（协议次版本 23）。**没有就不写。**
   *
   * 它与 `assignee` 是两句话，而两句话都要：`assignee` 说的是"哪一类执行者"
   * （同一个团里所有成员项共用一个值 `topos.team.member`），这一栏说的是"其中的哪一位"。
   * 少了它，线上每一条成员项长得一模一样——名册、每位的进度、「已派发几项给几个人」
   * 三样都画不出来，而那正是这个字段存在的全部理由。
   *
   * **上线的是身份，不是参数**（`topos-team-orchestration` D1）：上面那条「执行者的
   * 参数不上线」的裁决一个字都没改，作业的命令行、子代理的入参照旧留在运行时。
   * 由执行者信封自己声明哪一部分是身份（运行时的 `ExtensionAssignee.ref`）。
   *
   * **命名与处置跟 `WorkBlockedView.ref` 同一条习惯**：一个可定位的不透明标识。
   * 界面认得出（对得上名册里的某一位）就用它分组，认不出就当没有——
   * **消费者不必按它分支**，这与 `assignee` 本身的处置一致。
   *
   * **空串不写**：与 `dependsOn` 空表不写同一条理由，两种表示法混着发只会换来一帧
   * 内容为空的假增量。
   */
  readonly assigneeRef?: string;
  /**
   * 实际承接这一项的那一位的**展示身份**（协议 v2.7）。**没有就不写。**
   *
   * 与 `assigneeRef` 是两句话：`assigneeRef` 是并发键（同一位一次一件），这一栏只说「由谁承接」，
   * 同一位可以同时承接多项。`ref` 是执行者自有的不透明引用，消费者不必按它分支；`label` 可直接显示。
   */
  readonly performer?: WorkPerformerView;
  /** 仅 `status === 'blocked'` 时有意义。 */
  readonly blocked?: WorkBlockedView;
  /**
   * 按设计要等哪几项全部 `done`（协议次版本 17）。**一条都没有时不写这个字段。**
   *
   * 它是**声明**，不是运行时事实：建项时由调用方写下，此后不随状态变化，
   * 也不会在受阻解除时被抹掉。与它成对的 `blocked`（`awaiting-dependency` + `ref`）
   * 回答的是另一句话——"此刻卡在谁身上"，那一句由这份声明与各前置的状态**导出**，
   * 前置全 `done` 时消失。
   *
   * **两句话都要上线**，因为一句消失了另一句仍然成立：一条已经开工的项照样应该说得出
   * 它当初依赖谁，而只有 `blocked` 的线上形状表达不出这个——运行时那边禁止非 `blocked`
   * 的项携带受阻原因（留着就是一条过期的谎话），于是"等谁"这句话一解除就没了。
   *
   * **列表而不是单个值**：一项等两个前置是常态，合成一个就得挑一个说、丢掉另一个。
   * **顺序有意义**——写下的顺序就是声明者心里的优先顺序，"此刻卡在谁"取的是其中第一个
   * 未 `done` 的；按标识或时间重排会让界面上那句话每次刷新都可能换一个人。
   *
   * **判据是 `done` 而不是"终态"**：一条 `failed` 的前置同样挡住后继（与运行时必经项的
   * 判据逐字相同，"必经"说的是"必须完成"而不是"必须收尾"）。协议层不做这个判定，
   * 但它是这个字段的读法，写在这里免得每个消费者各猜一套。
   *
   * **协议层不校验它指向的项存在**：悬空标识是运行时不变量的活。线上解析不到时的处置
   * 与运行时同向——判**未满足**，宁可多等一次人工介入，不可放一个输入不存在的活出去。
   */
  readonly dependsOn?: readonly WorkItemId[];
  /**
   * 这一项身上生效过的豁免（协议次版本 10）。**一条都没有时不写这个字段。**
   *
   * 它上线而必经标记本身不上线，这份不对称是有意的：豁免**不改写原字段**（运行时那边
   * 被豁免的必经项仍记录着自己是必经的），而线上从来就看不到必经标记，于是**这份记录
   * 是线上唯一能说明"这里有过一次解除硬约束的决定"的东西**——这既是它必须上线的理由，
   * 也是 `constraint` 必须跟着上线的理由：连"解除的是哪一条"都没有，留痕就退化成
   * 一个感叹号。
   *
   * **列表而不是单个值**：跳过一个必经子项、再跳过整层未了结的子项，是两次各自有理由的
   * 决定（运行时的 `waivers` 同样只增不改）；合成一条就等于把其中一次的理由丢了。
   */
  readonly waivers?: readonly WorkWaiverView[];
}

/**
 * 一次工作项树的增量同步。
 *
 * **它自己不带任何序号**：顺序、去重与"错过了哪几帧"全部由帧头的 `seq` 与
 * `resume{fromSeq}` 负责（design §6）。在事件里再放一个版本号，等于让两套计数
 * 各自演化，而它们迟早在断线重连那一刻分岔——那时没有任何一端能判定谁对。
 *
 * `reset` 置位即**基线**：先清空再应用 `added`。基线不是第三种帧，只是本帧的退化形态；
 * 消费者中途接上来、或 `resume` 报了 `gap` 补不回差量时，服务端发一帧基线就对齐了。
 * 空的那几类**不写字段**——流式协议里每帧几个字节要乘以帧数。
 */
export interface WorkDeltaEvent {
  readonly type: typeof WORK_DELTA_EVENT;
  /** 置位表示"先忘掉你手里的，再听我说"。不置位即在既有状态上叠加。 */
  readonly reset?: true;
  readonly added?: readonly WorkItemView[];
  readonly changed?: readonly WorkItemView[];
  /** 墓碑：消失的项**必须点名**。靠"不再提起"表达删除，增量就无从与"没变"区分。 */
  readonly removed?: readonly WorkItemId[];
}

/**
 * 当前推进到哪一项。
 *
 * **与增量帧分开**，因为两者的频率差着数量级：焦点几乎每步都动，树结构很少动。
 * 捆在一起就等于每次移动焦点都要发一帧空的结构增量——而那恰是最高频的那一类帧。
 *
 * 它也不能由"哪一项是 `in_progress`"反推：一层被标记为可并行时进行中的项不止一个，
 * 而焦点按定义只有一个；焦点所在的那一项还可能正处于受阻状态。
 *
 * **只带标识不带整项**：那一项的内容早已随增量帧到过对端（与版本取代帧
 * 只带两个标识是同一条理由）。若消费者手里没有这个标识，那说明它已经失步，
 * 该做的是要一份基线，而不是从焦点帧里捡一份可能与增量矛盾的副本。
 */
export interface WorkFocusEvent {
  readonly type: typeof WORK_FOCUS_EVENT;
  /**
   * 焦点所在的项。**缺省即没有焦点**。
   *
   * 不为"被清除"另设一个值（`null`）：那会让同一个状态有两种线上写法，
   * 消费者必须挑一种去比较，而"该跟哪一种比"这个问题没有正确答案。
   * "曾经有过、现在没了"与"从来没有过"的区别已经写在事件流的先后顺序里了。
   */
  readonly id?: WorkItemId;
}

export interface WorkDeltaInput {
  readonly added?: readonly WorkItemView[];
  readonly changed?: readonly WorkItemView[];
  readonly removed?: readonly WorkItemId[];
}

/** 非空才写出这一类；空数组不上线（省的是每帧的字节，而帧数以千计）。 */
function withList<K extends string, T>(
  key: K,
  list: readonly T[] | undefined,
): Partial<Record<K, readonly T[]>> {
  return list === undefined || list.length === 0
    ? {}
    : ({ [key]: list } as Record<K, readonly T[]>);
}

/** 组装一帧增量。三类都空时得到一个可被 `isEmptyWorkDelta` 判定的空增量。 */
export function workDeltaEvent(input: WorkDeltaInput): WorkDeltaEvent {
  return {
    type: WORK_DELTA_EVENT,
    ...withList('added', input.added),
    ...withList('changed', input.changed),
    ...withList('removed', input.removed),
  };
}

/**
 * 组装一帧基线。**不写 `removed`**——它替换全部内容，"删掉谁"在这里没有意义，
 * 写了反而会让消费者去想"是先删还是先清空"。
 */
export function workSnapshotEvent(items: readonly WorkItemView[]): WorkDeltaEvent {
  return { type: WORK_DELTA_EVENT, reset: true, ...withList('added', items) };
}

/** 焦点帧。不传标识即"当前没有焦点"。 */
export function workFocusEvent(id?: WorkItemId): WorkFocusEvent {
  return id === undefined ? { type: WORK_FOCUS_EVENT } : { type: WORK_FOCUS_EVENT, id };
}

/**
 * 这一帧是不是什么都没说。生产侧据它跳过发送——**树没变就不该发帧**，
 * 与"树没变就不重复注入"是同一条纪律。
 *
 * 基线永远不算空：`reset` 加一棵空树说的是"把你手里的全清了"，那是一句实打实的话。
 */
export function isEmptyWorkDelta(event: WorkDeltaEvent): boolean {
  if (event.reset === true) {
    return false;
  }
  return (
    (event.added?.length ?? 0) === 0 &&
    (event.changed?.length ?? 0) === 0 &&
    (event.removed?.length ?? 0) === 0
  );
}
