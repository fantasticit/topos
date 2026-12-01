/**
 * 工作项：**一棵树，不是三套机制**（design §11）。
 *
 * 清单、后台作业、跨会话任务做成三种类型，模型每次建项都要先答一道
 * 「这该建哪一种」——那是它答不好、也不该由它答的问题。这里用两个**属性**区分形态：
 *
 *  - `scope`：会话 / 工作区。它决定这一项落在哪条流上，也决定它会不会被自动注入。
 *  - `assignee`：谁来干。自己、后台作业、用户，以及**能力块自带的执行者**（信封）。
 *
 * 于是「把一条清单项提升成跨会话任务」是改一个字段，不是重建一个对象——
 * 标识与历史都留着（spec：提升作用域不需要重建）。
 */
import type { BlobLocator } from '@topos/core';

/** 工作项标识。由调用方给，本模块不生成——与运行标识同规矩，避免为此依赖 `node:crypto`。 */
export type WorkId = string;

export const WORK_STATUSES = [
  'pending',
  'in_progress',
  'blocked',
  'done',
  'failed',
  'cancelled',
] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

/** 终态：不能再自行往前走的状态。重开必须是一次显式操作，不是一次普通的状态更新。 */
export const TERMINAL_WORK_STATUSES: readonly WorkStatus[] = ['done', 'failed', 'cancelled'];

/**
 * 装配配置口袋里的键（`WORK_CONFIG_KEY`）与通知码前缀。
 *
 * 线上事件类型**不再**由它拼出：硬切 C4 起一律走插件命名空间
 * `plugin.<pluginKey>.<local>`（`./wire/events.ts`），owner 由平台从类型里解析。
 */
export const WORK_NAMESPACE = 'topos.work';

export const WORK_SCOPES = ['session', 'workspace'] as const;
export type WorkScope = (typeof WORK_SCOPES)[number];

/**
 * 受阻原因。**结构化而非自由文本**，因为它要支撑一件具体的事：
 * 条件满足之后系统能自己把该项恢复为可执行。
 *
 * 每一支都带一个**可定位的标识**——没有它，「用户答完了，该恢复哪一项」就只能靠
 * 匹配一段人类可读文案，而那句话改一次措辞，自动恢复就永久失效且不会有东西报错。
 */
export type BlockReason =
  | { readonly kind: 'awaiting-user'; readonly requestId: string }
  | { readonly kind: 'awaiting-dependency'; readonly workId: WorkId }
  | { readonly kind: 'awaiting-approval'; readonly approvalId: string }
  | {
      readonly kind: 'awaiting-quota';
      readonly resource: string;
      /** 建议的重试间隔；端点没给就没有，**不许编一个**。 */
      readonly retryAfterMs?: number | undefined;
    };

export const BLOCK_REASON_KINDS = [
  'awaiting-user',
  'awaiting-dependency',
  'awaiting-approval',
  'awaiting-quota',
] as const;

/**
 * 可被豁免的硬约束。**封闭枚举**，只有三条。
 *
 * 开放式的豁免等于给每一条不变量配一把万能钥匙。这三条之所以可豁免，是因为它们表达的
 * 都是**一个可以被推翻的判断**：「这一步必须做」、「这些子项必须了结」与「这一项得先
 * 完成才轮得到后继」，三句话都可能在现实里被一次有理由的决定否掉（必经项永久失败、
 * 一条线整体作废、一个前置永久失败）。
 *
 * `awaiting-dependency` 是**判据取 `done` 的代价**（`topos-team-activity` 的 D1）：
 * 前置的判据与必经项一样是「必须完成」而不是「必须收尾」，于是一条 `failed` 的前置会把
 * 整条依赖链永久钉死。出路只能是显式豁免——**不许靠放宽判据绕过它**，放宽的代价是
 * 「前置失败了，后继照样被派出去做一件输入不存在的活」。它与 `required` 同一个形状：
 * 豁免落在**挡人的那一项**身上，一次决定放行所有后继。
 *
 * 结构性约束（同层单一进行中、成环、作用域越界、终态跳变）**不在这里**：它们不是判断，
 * 是树自身的完整性——豁免一次成环得到的不是"放宽的树"，是一棵读不出来的树。
 */
export const WAIVABLE_CONSTRAINTS = ['required', 'open-children', 'awaiting-dependency'] as const;
export type WaivableConstraint = (typeof WAIVABLE_CONSTRAINTS)[number];

/**
 * 一次豁免的留痕。
 *
 * **它与被豁免的标记并存，不改写它**：改写的话，事后只看得到「这一步本来就不必经」，
 * 看不到「这里有一条硬约束被人豁免过」，而后者才是审计要的东西。理由必填同理——
 * 一次没有理由的豁免在日志里与一次手滑无法分辨。
 */
export interface WorkWaiver {
  readonly constraint: WaivableConstraint;
  /** 非空。为什么这条约束在这一项上可以不作数。 */
  readonly reason: string;
}

/**
 * 能力块自带的执行者（`topos-pluggable-core` D5）。
 *
 * 此前 `WorkAssignee` 是个硬编码的五支联合，而 team / subagent / workflow 三块各自
 * 往里塞了一支——**不开放它，那三块都搬不走**。
 *
 * 开放走**信封**而不是把 `kind` 放成 `string`：后者会让全仓每一处
 * `assignee.kind === 'job'` 的收窄当场失效（`WorkAssigneeKind` 里多一支 `string`
 * 之后，收窄到 `'job'` 得到的仍是"要么是 job 要么是那支开放的"，
 * `assignee.command` 当场不可访问）。信封只加一支字面量判别支，收窄一处不受影响。
 *
 * 与会话事件的 `ExtensionEvent`、协议层的 `$unknown` 是同一个形状——**不解释的东西
 * 一律套信封**，这条在三处一致。
 */
export interface ExtensionAssignee {
  readonly kind: 'extension';
  /** 执行者种类，形如 `<pluginId>.<name>`。它就是执行体注册表的键。 */
  readonly extKind: string;
  /**
   * 这一支执行者的**实例身份**：成员名、作业别名这一类（`topos-team-orchestration` D1）。
   * **它上线**（`WorkItemView.assigneeRef`），`params` 不上线。
   *
   * ## 为什么身份与参数必须在**类型上**分开
   *
   * 协议那条裁决——「执行者的参数（作业的命令行）不上线：线上只需要『谁在干』，
   * 『用什么参数干』属于运行时」——**是对的**，被它误伤的是另一件事：**成员名不是
   * 参数，是身份**。整包透传 `params` 等于为了一个字符串放行一个开放对象；
   * 而"线上永远说不出派给了谁"的代价是界面上画不出名册、画不出每个人在干什么。
   *
   * ## 为什么是一栏，而不是 `params` 里的一个约定键
   *
   * `params` 是 `Record<string, unknown>`，约定键没有任何一层拦得住写错；而投影
   * （`publish.ts`）与并发判据（`gates.ts`）两处都要读它——一个拼错的 `params.ref`
   * 在两处各自静默退化成"没有身份"，没有一处会报错。做成字段，写错当场编译不过。
   *
   * **缺省即这一支没有实例身份**（作业、子代理今天都不给），那时投影一个字都不写。
   */
  readonly ref?: string | undefined;
  /**
   * 实际承接这一项的那一位的**展示身份**：`ref` 是执行者自有的不透明引用，`label` 是可直接显示的名字。
   *
   * **它不是并发键**。上面的 `ref` 决定「同一位一次只承接一项」（`gates.ts`）；这一栏只回答
   * 「这一项由谁承接」，同一位可以同时承接多项。两件事混成一栏，同一位的并行任务就会互相阻塞。
   * 本包不解释 `ref` 的取值，也不查任何表。**缺省即执行者没有提供展示身份**，投影一个字都不写。
   */
  readonly performer?: WorkPerformer | undefined;
  /** 执行体自己认识的参数。本包一个字段都不解释。 */
  readonly params: Readonly<Record<string, unknown>>;
}

/** 执行者信封上的展示身份（`ExtensionAssignee.performer`）。 */
export interface WorkPerformer {
  readonly ref: string;
  readonly label: string;
}

/**
 * 谁来干这一项。
 *
 * **只剩三支字面量 + 一支信封**（D5 的另一半）：`subagent` 与 `member` 此前是硬编码在
 * 这里的两支，而它们的执行机器分别住在 `@topos/plugin-subagent` 与 `@topos/plugin-team`
 * ——留在这里等于让本包认识两个它并不依赖的包。两支现在走 `ExtensionAssignee`
 * （`extKind` 分别是那两个包导出的常量），`dispatchKeyOf` 把它们与 `job` 排进同一个
 * 键空间，执行体注册表因此不必区分"内置的"和"插件带来的"。
 *
 * 留在这里的三支各有理由：`job` 的执行机器就在本包（`job.ts`）；`self` 与 `user`
 * **按定义没有执行体**（前者是 agent 自己在推，后者是在等一个人），它们是
 * `SelfDrivenAssigneeKind` 的全部内容，也是"查不到执行体"与"本来就没有执行体"
 * 分得开的支点。
 */
export type WorkAssignee =
  | { readonly kind: 'self' }
  | { readonly kind: 'job'; readonly command: string }
  | { readonly kind: 'user' }
  | ExtensionAssignee;

/** 这一项是谁提出来的。用于呈现与审计，不参与任何判定。 */
export type WorkOrigin =
  | { readonly kind: 'model' }
  | { readonly kind: 'workflow'; readonly ref: string }
  | { readonly kind: 'user' };

export interface WorkItem {
  readonly id: WorkId;
  readonly parentId?: WorkId | undefined;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly status: WorkStatus;
  /** 仅 `blocked` 时有意义；离开该状态时必须一并清掉，留着就是一条过期的谎话。 */
  readonly blockReason?: BlockReason | undefined;
  /**
   * **声明**：按设计要等哪几项全部 `done` 才轮得到这一项。
   *
   * 与上面那条 `blockReason` 是两件事，**不许合并**：
   *
   *  - `dependsOn` 由调用方在**建项时**写下，**不随状态变化、不被抹掉**——它回答的是
   *    「按设计这一项要等谁」，一条静态事实；
   *  - `blockReason` 是运行时的**此刻卡在谁**，由前者与各前置的状态驱动，前置全 `done`
   *    时解除。契约上它离开 `blocked` 就必须清空（`coherenceProblem`），所以它**存不住**
   *    一份声明——`pending` 的项根本携带不了它。
   *
   * 判据是 `done` 而不是「终态」，与 `gates.ts` 的必经项逐字同义：`failed` / `cancelled`
   * 的前置**同样挡住**后继。放宽它的代价是把一个输入根本不存在的活派出去。
   *
   * 三条硬形状（`depends.ts` 强制）：不许成环、前置的作用域必须 ≥ 本项、前置必须存在。
   */
  readonly dependsOn?: readonly WorkId[] | undefined;
  /** 启用时，执行者必须持久化产出，才能将本次尝试结算为完成。 */
  readonly requiresOutput?: true | undefined;
  readonly scope: WorkScope;
  readonly assignee: WorkAssignee;
  /**
   * 本项的**子层**是否允许多个同时进行中。
   *
   * 标记挂在**父项**上而不是每个子项上：spec 说的是「该层被标记为可并行」，
   * 而层就是"同一个父项下的那批兄弟"。挂在子项上会出现「一半兄弟说能并行、
   * 一半说不能」的自相矛盾状态，且没有任何地方能判它谁对。
   */
  readonly parallelChildren?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly needsApproval?: boolean | undefined;
  /**
   * **这一项先摆着，别自动交出去**（`topos-team-orchestration` D5）。
   *
   * **它不是一道闸**：本包的不变量一条都不读它，调用方显式推进一个 `hold` 的项照样
   * 推得动。它唯一的读者是**调度器**（今天是 `@topos/plugin-team` 的自动派发）。
   * 做成闸的话，一个压着的项就再也开不了工，而"先摆着"与"作废了"是两件事。
   *
   * 它存在的理由是：自动派发的缺省从「只推声明了前置的项」改成「派得出去的一律推」
   * 之后，「先把几件事摆好、想清楚了再一起交出去」这个意图在树上**再也表达不出来**
   * ——建项这个动作本身就成了交出去的意思。
   *
   * **不上线**（`WorkItemView` 没有对应栏）：端上今天没有任何一处消费它，
   * 多一栏就多一次协议变更。代价如实记着——界面因此分不出「被压着」与「还没轮到」。
   *
   * **它跨 `reopen` 存活**（三期评审核实出来的，写在这里免得下一个人以为它会被清掉）。
   * 压住 → 手动推进 → 跑砸了 → `reopen` 回到 `pending`，这一栏仍然是 `true`，
   * 自动派发从此一直跳过它。按上面那条定义（它只对调度器说话、不是一道闸）这是自洽的：
   * `reopen` 取消的是"终结"这一个决定，不是"先摆着"那一个——顺手清掉它等于让一次重开
   * 替调用方撤销一个他没提过的决定。**代价是它没有任何现象**：要放下来只能显式改这一栏，
   * 否则那一项会安静地停在待办上。
   */
  readonly hold?: boolean | undefined;
  /**
   * 这一项身上生效过的豁免。**只增不改**：每次 `waive` 追加一条。
   *
   * 单独成一个字段而不是把 `required` 抹掉，是这条机制的全部意义所在——
   * 抹掉之后「这里有过一次豁免」就查不出来了，而那正是要留的痕。
   */
  readonly waivers?: readonly WorkWaiver[] | undefined;
  readonly origin: WorkOrigin;
  /**
   * 这一项在哪些会话里被推进过。跨会话任务靠它回答"上次是谁在做"。
   *
   * 类型写成 `string` 而不是 `SessionId`：会话事件那一侧要反过来引用本文件的
   * `WorkOperation`（工作项操作要落成一种记账事件），两边互相 import 会成环。
   * 断在这里代价最小——`SessionId` 本来就是 `string` 的别名。
   */
  readonly sessions?: readonly string[] | undefined;
  /**
   * 收尾原因。仅 `failed` / `cancelled` 时有意义。
   *
   * **必须是自己的字段，不许塞进 `detail` 用分隔符切。** 塞进去的话，"为什么失败"
   * 就依赖一段分隔符文案，改一次措辞所有读取方一起失效——与 `BlockReason` 必须结构化
   * 是同一条理由。作业（`work/job.ts`）与子代理（`subagent/registry.ts`）都要写它。
   */
  readonly terminalReason?: string | undefined;
  /**
   * 开始推进的时刻（epoch 毫秒）。
   *
   * 有它，重启后才答得出"这活干了多久了"；没有它，任何进程内记的开始时间在重启后
   * 都会变成谎话，而唯一诚实的做法是不给——那正是本字段要避免的窘境。
   */
  readonly startedAt?: number | undefined;
  /** 作业类项的输出落点（超阈溢出后的定位符）。 */
  readonly outputLocator?: BlobLocator | undefined;
  /**
   * **哪个运行时实例在跑它**。
   *
   * 与压缩锁的 `lifecycleId` 同一个用途、同一个理由：进程死了之后，一条仍然写着
   * `in_progress` 的项没有任何办法自证——它到底还在跑，还是随进程一起没了？
   * 记下持有者之后，"标识不是当前实例的进行中项"就是一个可判定的孤儿。
   *
   * **不限于作业**：后台作业、团队成员、子代理都由某个实例里的执行体握着，三者
   * 死法一模一样。此前这句注释写的是"作业类项"，而写它的只有子代理那条路
   * （`subagent/registry.ts` 建项时盖章）——作业与成员从来没有人盖过章，于是
   * 孤儿判定在产线上恒为空表。现在由 `claim.ts` 在"进入进行中"那一刻统一盖。
   */
  readonly lifecycleId?: string | undefined;
  /**
   * 同一标识每次进入运行态时递增的执行尝试代号。由工作项树生成，模型与协议面均不可见。
   * 历史记录可缺席；第一次重新进入运行态时从 1 开始。
   */
  readonly attempt?: number | undefined;
  /**
   * 这一项是**哪一项的重发**。
   *
   * 与 `terminalReason` 分工明确：那句话是给人读的（"已由谁接手"），这个字段是给
   * 机器数的（"这件事重发过几次"）。**不许合成一个**——把链藏在一段中文里，
   * 计数就得去解析那句话，而那句话改一次措辞，"最多重发两次"这条限制就永久失效
   * 且不会有东西报错（与 `BlockReason` 必须结构化是同一条理由）。
   *
   * 只由重发这条路径写入；普通派发一个字都不带。
   */
  readonly retryOf?: WorkId | undefined;
}

// ── 树操作 ────────────────────────────────────────────────────────────────

/**
 * 一次操作的拒绝码。**调用方分流靠它，不靠匹配文案**（与工具面同规矩）。
 */
export const WORK_REJECTION_CODES = [
  /** 同层已有进行中的项，且该层未标记可并行。 */
  'layer-busy',
  /** 状态跳变非法（如从终态直接回到进行中）。 */
  'illegal-transition',
  /** 父项不存在。 */
  'parent-missing',
  /** 挂靠会成环。 */
  'cycle',
  /** 子项的作用域比父项更宽——工作区级的项不能挂在会话级的项下面。 */
  'scope-mismatch',
  /** 标识重复。 */
  'duplicate-id',
  /** 这一项根本不存在。 */
  'not-found',
  /** 条件更新的权威前态已经变化；调用方必须重读并重新裁决。 */
  'stale-write',
  /** 入参本身不合法（空标题、未知状态等）。 */
  'invalid-input',
  /**
   * 挡在前面的那一项还没完成，因而后继不得进入进行中。
   *
   * **与 `layer-busy` 分开**：那条说的是"现在有人在跑，等它让位"，可以由对方受阻解开；
   * 这条说的是"顺序上还轮不到你"，只能由对方**完成**解开。合并之后，调度器
   * 就只能靠读中文来决定下一步该干什么。
   *
   * **两个生产者共用这一个码**：同层排在前面的必经项（`required`），以及 `dependsOn`
   * 声明的前置。不为后者另开一个码，是因为成因（对方没 `done`）、出路（先完成它，
   * 或对它提交一次豁免）与调用方该做的改道逐字相同——分成两个码只是让每个消费者
   * 多认一个字符串，而它们对这两条的处置一模一样。挡人的那一项走
   * `details.conflictingId`（必经那一支历来走 `details.openChildren`，两支各自的
   * 契约不变）。
   */
  'required-pending',
  /**
   * 该项声明了需审批，而树上没有一条已登记的待审批记录。
   *
   * **不是 `invalid-input`**：参数一个字没错，出路是**去取得审批**；
   * 也不是 `illegal-transition`：`pending → in_progress` 本身完全合法，
   * 非法的是"没问过人就开工"。
   */
  'approval-required',
  /**
   * 落盘的记录与它所在的流对不上（会话流里出现工作区流的记录，或反之）。
   *
   * **与 `invalid-input` 分开**：后者说的是"模型传了个空标题"，前者说的是"一次串流
   * 事故"。合成一个码，调用方就只能靠读文案来区分一次笔误和一次数据损坏。
   */
  'stream-mismatch',
  /**
   * 这一项之下还有**未了结的同域后代**，因而它不能被声称完成。
   *
   * **不是 `illegal-transition`**：`pending → done` 这次跳变本身完全合法，非法的是
   * 「说自己做完了」这句话——子项还没了结，它就是假的。也**不是 `layer-busy`**：
   * 那条说的是"同层有人在跑，等它让位"，出路在**兄弟**身上；这条的出路在**后代**
   * 身上（把它们了结，或对本项豁免 `open-children`）。
   *
   * `cancelled` / `failed` 永远走不到这个码：放弃是一个决定，无条件生效并级联收尾。
   */
  'open-children',
  /**
   * 父项已处于终态，因而其下不得新增子项、也不得把已终结的子项重开。
   *
   * **不是 `parent-missing`**：父项在，只是已经终结了，而这两件事的出路完全相反——
   * 前者要去建一个父项，后者要去 `reopen` 现有的那一个。也**不是 `illegal-transition`**：
   * 建项这条路径上根本没有跳变可言；重开那条路径上非法的也不是本项的跳变，是父项的状态。
   *
   * 两个入口共用一个码：成因（父项处于终态）与出路（先重开父项）逐字相同，
   * 拆成两个码只是在重复调用方本来就知道的东西——它自己发的是哪种操作。
   */
  'parent-terminal',
  /**
   * 试图豁免一条**不在封闭枚举里**的约束。
   *
   * **不是 `invalid-input`**：出路不是"把参数写对"，而是"这条路根本不存在"——
   * 结构性约束没有豁免形态，调用方必须换一条路（去满足它）。合成 `invalid-input`
   * 的话，调用方会以为换个写法再试一次就能过，于是原地打转。
   */
  'not-waivable',
  /**
   * 盘上的记录用的是改造前的裸执行者（`subagent` / `member`）。design §23.4 裁决不兼容：
   * 读到即报错、不执行、不迁移（`legacy-assignee.ts`）。出路只有一条——删掉重建。
   */
  'legacy-assignee',
] as const;
export type WorkRejectionCode = (typeof WORK_REJECTION_CODES)[number];

/**
 * 一个受阻条件被满足的信号：用户答了、依赖完了、审批过了、配额回来了。
 *
 * 形状与 `BlockReason` 对齐（同样的 kind + 同样那个可定位标识），因为匹配本来就是
 * 拿标识对标识。**这正是受阻原因必须结构化的兑现处**：换成自由文本，这里就只能去
 * 匹配一段人类可读的句子，而那句话改一次措辞，自动恢复就永久失效且不会有东西报错。
 *
 * 住在这里而不是 `tree.ts`：作业完成（`work/job.ts`）与工具面都要产出它，
 * 让它们反过来依赖不变量模块会形成一条别扭的依赖方向。
 */
export type BlockResolution =
  | { readonly kind: 'awaiting-user'; readonly requestId: string }
  | { readonly kind: 'awaiting-dependency'; readonly workId: WorkId }
  | { readonly kind: 'awaiting-approval'; readonly approvalId: string }
  | { readonly kind: 'awaiting-quota'; readonly resource: string };

export type WorkOperation =
  | { readonly kind: 'create'; readonly item: WorkItem }
  | {
      readonly kind: 'update';
      readonly id: WorkId;
      readonly status?: WorkStatus | undefined;
      readonly title?: string | undefined;
      readonly detail?: string | undefined;
      /**
       * 挪到哪个父项下面。**`undefined` = 这次不动它，`null` = 挪回根层**——
       * 与下面 `blockReason` 同一套三态约定。混为一谈的话，一次改标题的更新会顺手把
       * 这一项甩回根层，而没有任何一处会报错。
       *
       * 没有这个字段的后果实测过：根层恒为串行（`gates.ts` 第 1 条），而
       * `parallelChildren` 只能挂在父项上，于是"让几个根层的项并行"这件事的**唯一**
       * 出路就是把它们挪到同一个父项下面。那条出路此前不存在，用户被迫走
       * 取消 → 同标识重建 → 撞 `duplicate-id` → 换标识 → 层级还是不对 这一路。
       * 一条规则只留下一条出路时，那条出路必须存在。
       */
      readonly parentId?: WorkId | null | undefined;
      /**
       * 放开 / 收起**这一项的子项**能不能同时进行。
       *
       * 与建项时同一个含义（标在父项上，不是标在要并行的那些项上），差别只是可以事后
       * 改：树往往是先搭出来、跑起来之后才发现某一层该放开。
       */
      readonly parallelChildren?: boolean | undefined;
      /**
       * 压住 / 放下这一项（`WorkItem.hold`）。
       *
       * **必须有更新这一路**：只给建项那一条的话，`hold` 就是一个上得去下不来的闩，
       * 而"想好了，交出去吧"正是它存在的全部理由。与 `parallelChildren` 同一套三态：
       * 不给这个键 = 这次不动它，`false` = 明确放下来。
       */
      readonly hold?: boolean | undefined;
      readonly blockReason?: BlockReason | null | undefined;
      readonly assignee?: WorkAssignee | undefined;
      readonly outputLocator?: BlobLocator | undefined;
      readonly terminalReason?: string | undefined;
      readonly startedAt?: number | undefined;
      /**
       * 盖章：**哪个运行时实例从此刻起持有这一项**（`claim.ts`）。
       *
       * 它与 `status: 'in_progress'` 必须落在**同一次 `apply`** 里，因此只能是一个操作
       * 字段，不能是"推进之后再补一次写"：两次写之间进程死掉的话，那一项既在进行中
       * 又没有持有者，正是孤儿判定唯一判不出来的那种形状。
       *
       * **模型面一个字都碰不到它**（`tools.ts` 的入参表里没有这一项）：持有者是运行时
       * 的事实，不是模型可以声明的东西——能声明就能伪造，而伪造它等于伪造"谁还活着"。
       */
      readonly lifecycleId?: string | undefined;
      /**
       * 仅当权威记录仍匹配这份前态时更新。比较与写入由 WorkStore 在同一写临界区完成。
       * 只供运行时协调使用；模型工具面不暴露这些字段。
       */
      readonly ifStatus?: WorkStatus | undefined;
      readonly ifAssignee?: WorkAssignee | undefined;
      /** `null` 表示要求当前记录没有 `hold` 字段；与明确的 `false` 不同。 */
      readonly ifHold?: boolean | null | undefined;
      /** `null` 表示要求当前记录没有 `lifecycleId`。 */
      readonly ifLifecycleId?: string | null | undefined;
      /** `null` 表示要求当前记录没有 `attempt`。 */
      readonly ifAttempt?: number | null | undefined;
    }
  /** 作用域提升：**只改这一个字段**，标识与历史照旧（spec 的验收点）。 */
  | { readonly kind: 'rescope'; readonly id: WorkId; readonly scope: WorkScope }
  /** 从终态显式重开。单独成一种操作而不是一次普通更新——重开是个决定，不是笔误。 */
  | { readonly kind: 'reopen'; readonly id: WorkId }
  /**
   * 豁免一条硬约束。**单独成一种操作**，理由与 `reopen` 逐字相同：
   * 豁免是个决定，不是笔误。做成 `update` 的一个补丁字段的话，一次豁免在日志里
   * 与一次手滑长得一模一样，而事后没有任何东西能把两者分开。
   */
  | {
      readonly kind: 'waive';
      readonly id: WorkId;
      readonly constraint: WaivableConstraint;
      /** **必填且非空**。为什么这一项上这条约束可以不作数。 */
      readonly reason: string;
    };

/**
 * 拒绝的结构化细节。
 *
 * **理由与 `BlockReason` 必须结构化是同一条**：`layer-busy` 要说清是谁占着位置，
 * 而调用方（调度器、工具面）据它自动改道；只写进人类可读的 message，
 * 那个标识就只能靠解析一句中文拿到，而那句话改一次措辞就全失效。
 */
export interface WorkRejectionDetails {
  /** `layer-busy`：正占着这一层的那一项。 */
  readonly blockedBy?: WorkId | undefined;
  /** `duplicate-id` / `cycle` 等：撞上的那一项。 */
  readonly conflictingId?: WorkId | undefined;
  /** 批量操作里被拒的是第几步（从 0 起）。整批不落盘，但调用方要知道卡在哪。 */
  readonly index?: number | undefined;
  /**
   * `open-children` / `required-pending`：挡住这次完成的那些后代。
   *
   * **必须是标识的列表，不能只写进 message**：模型拿到它才知道该去了结谁；
   * 只给一句中文的话，它只能对同一个父项原地重试，或者去解析那句话——而那句话
   * 改一次措辞，所有调用方一起失效。
   */
  readonly openChildren?: readonly WorkId[] | undefined;
}

export type WorkApplyResult =
  | {
      readonly ok: true;
      readonly items: readonly WorkItem[];
      readonly changed: readonly WorkId[];
      /** 本批中真正从非进行中转入 `in_progress` 的项。 */
      readonly entered?: readonly WorkId[] | undefined;
      /**
       * 本批中真正从运行态转入 `cancelled` 的原始执行尝试。
       *
       * 必须由存储写临界区产出完整快照：取消副作用要发给转换前实际运行的执行者，不能用
       * 落盘后的 `items`（同一次更新可能同时改派），也不能在临界区外预读后猜。
       */
      readonly cancelledAttempts?: readonly WorkItem[] | undefined;
      /**
       * 这次操作**被级联收尾**的那些项（`changed` 的子集）。
       *
       * 单开一个字段而不是让调用方去 diff：级联取消带活进程的作业时必须真的中止它，
       * 而"该中止哪几个"要有一条机器可读的通路。`terminalReason` 里那句中文是给人看的，
       * 靠解析它去 `abort()` 进程，是把一条会烧 CPU 的路径押在措辞上。
       */
      readonly cascaded?: readonly WorkId[] | undefined;
    }
  | {
      readonly ok: false;
      readonly code: WorkRejectionCode;
      readonly message: string;
      readonly details?: WorkRejectionDetails | undefined;
    };

// ── 视图 ──────────────────────────────────────────────────────────────────

/**
 * 一步注入的视图。
 *
 * **不是整棵树**：工作区级的项可能成百上千，全灌进去等于用清单把上下文吃光，
 * 而模型真正需要的只有"我现在在哪、周围有什么、什么卡住了"。
 */
export interface WorkView {
  readonly focusId?: WorkId | undefined;
  /** 焦点 + 祖先链 + 同层兄弟 + 直接子项 + 全部受阻项，去重后按树序排列。 */
  readonly items: readonly WorkItem[];
  /** 渲染成给模型看的文本。**这段文本要原样进事件**，投影不得再拼任何东西。 */
  readonly text: string;
}

// ── 持久化接缝 ────────────────────────────────────────────────────────────

/**
 * 工作项的落点。
 *
 * 两条流：会话作用域的项进会话日志，工作区作用域的项进 `<ws>/work/*.jsonl`。
 * **状态不受压缩影响**——压缩遮蔽的是模型历史里的消息，不是这条流
 * （见 `topos-work-tree/proposal.md` 的裁决）。
 */
export interface WorkStore {
  /** 读回全部工作项。纯粹从已落盘的记录重建，进程重启后结论逐条相同。 */
  load(): Promise<readonly WorkItem[]>;
  /** 追加一批操作。返回落盘后的完整集合。 */
  apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult>;
}

export class WorkError extends Error {
  readonly code: WorkRejectionCode;

  constructor(code: WorkRejectionCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WorkError';
    this.code = code;
  }
}
