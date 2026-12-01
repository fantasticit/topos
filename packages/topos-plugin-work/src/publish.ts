/**
 * 把工作树的变化**发到事件流上**。
 *
 * 线上为工作树留了增量帧（`./wire` 的 `WORK_DELTA_EVENT`），界面那边 `TaskListCard` 也早就写好了
 * 在等它。而 `diffWorkItemViews`——它的唯一生产者——**此前全仓零调用者**，
 * `WorkItemView` 除了协议模块自己没有任何生产方。实测：`work_create` 返回
 * `status: "ok"`，一帧增量都没发；用户看到的是「任务列表」点开永远是空的。
 * 不是渲染错，是那条事件从来没人发过。
 *
 * ## 为什么包在 `WorkStore` 外面，而不是塞进工具里
 *
 * 写工作项的入口不止一个：四个 `work_*` 工具、流程实例化、子代理账本、作业收尾。
 * 挂在工具上就得挂四遍，而漏掉的那一遍不会有任何现象——界面只是少更新一次。
 * `WorkStore.apply` 是**所有写入的唯一出口**，包在这里是唯一一处。
 */
import type { AgentEvent } from '@topos/core/protocol';

import { dispatchKeyOf } from './executors.js';
import { workFrame } from './frames.js';
import { diffWorkItemViews } from './wire/sync.js';
import { workSnapshotEvent, type WorkItemView } from './wire/view.js';
import type { BlockReason, WorkApplyResult, WorkItem, WorkStore } from './types.js';

/** 执行者信封上的展示身份 → 线上那一栏。只投两格都非空的；本包不解释它们的取值。 */
function performerViewOf(item: WorkItem): Pick<WorkItemView, 'performer'> {
  const performer = item.assignee.kind === 'extension' ? item.assignee.performer : undefined;
  if (
    performer === undefined ||
    typeof performer.ref !== 'string' ||
    typeof performer.label !== 'string' ||
    performer.ref === '' ||
    performer.label === ''
  ) {
    return {};
  }
  return { performer: { ref: performer.ref, label: performer.label } };
}

/**
 * 运行时的工作项 → 线上形状。
 *
 * **逐个挑，不整体转发**：`origin`、`sessions`、产出定位符是运行时与资料库的账，
 * 界面用不上；把它们发出去只是让每帧变大、让线上契约多背几个字段。
 * 协议那边挑字段的理由写在 `WorkItemView` 的注释里，这里逐条对齐。
 *
 * `assignee` 拍平成**不透明分类字符串**（运行时那份是带 `kind` 的对象）：
 * 线上只需要"谁在干"，"用什么参数干"属于运行时。
 *
 * **取的是派发键，不是 `kind`**（D5 的另一半）。`subagent` / `member` 两支已经改走
 * `ExtensionAssignee` 信封，它们的 `kind` 一律是 `'extension'`——照旧取 `kind` 的话，
 * 界面上一条派给成员的项与一条派给子代理的项长得一模一样，都叫 `extension`，而
 * 「谁在干」正是这个字段存在的全部理由。`dispatchKeyOf` 把内置的与能力块带来的排进
 * **同一个键空间**，于是线上取值从 `member` / `subagent` 变成
 * `topos.team.member` / `topos.subagent`，仍然是一个不透明分类，只是命名空间说得出出处。
 */
export function workItemViewOf(item: WorkItem): WorkItemView {
  return {
    id: item.id,
    ...(item.parentId === undefined ? {} : { parentId: item.parentId }),
    title: item.title,
    ...(item.detail === undefined ? {} : { detail: item.detail }),
    status: item.status,
    scope: item.scope,
    assignee: dispatchKeyOf(item.assignee),
    /*
     * **执行者的实例身份跟着上线**（协议次版本 23）：`assignee` 说的是"哪一类"，
     * 这一栏说的是"其中的哪一位"。同一个团里所有成员项的派发键完全相同，
     * 少了这一栏，线上根本分不出这一项派给了谁——名册与每位的进度都画不出来。
     *
     * **上线的是身份，不是参数**：`params` 照旧一个字段都不发（上面那段说了理由），
     * 由执行者信封自己声明哪一部分是身份（`ExtensionAssignee.ref`）。
     *
     * **空缺与空串都不写**，与 `dependsOn` 空表不写同一条理由，也与 `work-sync.ts`
     * 那边把两者判为同一句话严丝合缝：两种表示法混着发只会换来一帧内容为空的假增量。
     */
    ...(item.assignee.kind !== 'extension' ||
    item.assignee.ref === undefined ||
    item.assignee.ref === ''
      ? {}
      : { assigneeRef: item.assignee.ref }),
    // 展示身份（协议 v2.7）：与并发键分开上线；两格任一为空就整栏不写。
    ...performerViewOf(item),
    ...(item.blockReason === undefined ? {} : { blocked: blockedViewOf(item.blockReason) }),
    /*
     * **依赖声明要上线，而且与 `blocked` 是两句话**（协议次版本 17）。
     *
     * `blocked`（`awaiting-dependency` + `ref`）只说得出「此刻卡在谁身上」，它在前置全部
     * 满足的那一刻就消失；「按设计要等哪几项」只活在这份声明里。少了它，线上永远分不出
     * 「一条链上的下一环」与「一个多路汇合点」——而那正是这个字段存在的全部理由。
     *
     * 漏掉这一行是一次真实的翻车：`satisfies` 拦不住（可选字段少一个照样满足），
     * `sameDependsOn` 因此成死代码、面板那格恒空，而**每一层各自都有用例**。
     * 端到端那条守在 `test/publish.test.ts` 的「依赖声明一路带到线上那一帧」。
     *
     * **空列表不写**，与 `waivers` 同一条理由，也与 `sameDependsOn` 把「空」与「没写」
     * 判为相等严丝合缝：两者说的都是「这一项不依赖谁」，两种表示法混着发只会换来
     * 一帧内容为空的假增量。
     *
     * 拷成新数组而不是转发引用：运行时那份是自己的账，线上这份此后要被 diff 逐元素比对，
     * 共享一个数组等于让协议侧的历史快照跟着运行时一起变。
     */
    ...(item.dependsOn === undefined || item.dependsOn.length === 0
      ? {}
      : { dependsOn: [...item.dependsOn] }),
    ...(item.waivers === undefined || item.waivers.length === 0
      ? {}
      : {
          waivers: item.waivers.map((waiver) => ({
            constraint: waiver.constraint,
            reason: waiver.reason,
          })),
        }),
    /*
     * `satisfies` 而不是 `as`：一个裸断言会把**所有**不匹配一并压掉。运行时的
     * 状态集与协议视图的状态集今天内容相同，哪天运行时加一档而协议没跟，
     * `as` 会静默把一个非法值发上线——而运行时与协议分家的全部意义，
     * 正是让那件事在编译期就红。
     */
  } satisfies WorkItemView;
}

/**
 * 受阻原因 → 线上形状。
 *
 * 运行时那份是**判别联合**，四档各自带着自己的标识字段（`requestId` /
 * `workId` / `approvalId` / `resource`）。线上只回答界面要问的那句话：
 * 「它为什么停着，我该去看哪个东西」——因此拍平成 `kind` + 一个可定位的 `ref`。
 * 这也是协议那边刻意只留两个字段的理由：新增一种受阻类别不需要新的线上形状。
 */
function blockedViewOf(reason: BlockReason): { kind: string; ref?: string } {
  if (reason.kind === 'awaiting-user') {
    return { kind: reason.kind, ref: reason.requestId };
  }
  if (reason.kind === 'awaiting-dependency') {
    return { kind: reason.kind, ref: reason.workId };
  }
  if (reason.kind === 'awaiting-approval') {
    return { kind: reason.kind, ref: reason.approvalId };
  }
  return { kind: reason.kind, ref: reason.resource };
}

export interface PublishingStoreOptions {
  readonly store: WorkStore;
  /** 事件出口。不给即不发——但那时压根不该包这一层。 */
  readonly emit: (event: AgentEvent) => void;
  /**
   * 每次发帧之后的视图全集（`baseline` 为真即对齐帧）。展示描述符的生产者（`presenter.ts`）
   * 从这里取数，与增量帧同一个时刻、同一份视图——两处各算一遍迟早对不上。
   */
  readonly onPublished?: ((items: readonly WorkItemView[], baseline: boolean) => void) | undefined;
}

/**
 * 包一层会发增量的 `WorkStore`。
 *
 * 状态只有一份：上一次发出去的那批视图。`apply` 之后拿新的一批来 diff，
 * **空增量不发**——每帧几个字节要乘以帧数，而工作项一次操作可能一条都没动
 * （被拒的操作照样返回完整集合）。
 */
export function publishingWorkStore(options: PublishingStoreOptions): WorkStore {
  let previous: readonly WorkItemView[] = [];
  let baselineSent = false;

  /*
   * **第一帧发基线，不发增量。**
   *
   * 中途接上来的消费者（刷新、重连）手里什么都没有，一帧 `added` 与一帧基线
   * 在它看来一样；但对**已经有状态**的消费者，基线才说得出"忘掉你手里的"。
   * 运行开始时工作树可能已经有跨会话的项——那些不是这次运行"新增"的。
   *
   * 空树不发：`reset` 加一棵空树说的是"把你手里的全清了"，而这一刻要说的是
   * "你手里本来就没有"。
   */
  const sendBaseline = (items: readonly WorkItemView[]): void => {
    baselineSent = true;
    previous = items;
    if (items.length > 0) {
      options.emit(workFrame(workSnapshotEvent(items)));
    }
    options.onPublished?.(items, true);
  };

  const publish = (items: readonly WorkItem[]): void => {
    const next = items.map(workItemViewOf);
    if (!baselineSent) {
      sendBaseline(next);
      return;
    }
    const delta = diffWorkItemViews(previous, next);
    previous = next;
    if (
      (delta.added?.length ?? 0) + (delta.changed?.length ?? 0) + (delta.removed?.length ?? 0) >
      0
    ) {
      options.emit(workFrame(delta));
      options.onPublished?.(next, false);
    }
  };

  return {
    async load(): Promise<readonly WorkItem[]> {
      const items = await options.store.load();
      publish(items);
      return items;
    },
    async apply(operations): Promise<WorkApplyResult> {
      /*
       * **前态要在动手之前取。**
       *
       * 这一轮第一次碰工作项就是一次写时（没有团队的场合 `work_create` 直接落
       * `apply`，`tools/work-tools.ts` 那条 `gate` 只在配了团队时才先读一次），
       * 拿 `apply` 之后的结果当基线，等于把这一轮刚建出来的项也裹进快照——一帧同时
       * 说了两句话：「这是你开始前就有的」和「这是刚发生的」。消费者从此分不开，
       * 而它必须分得开：树是跨轮次、跨会话的**状态**，只有增量才是**这一轮的事**。
       */
      if (!baselineSent) {
        sendBaseline((await options.store.load()).map(workItemViewOf));
      }
      const result = await options.store.apply(operations);
      // 被拒的操作没有 `items`——那次什么都没动，没有增量可发。
      if (result.ok) {
        publish(result.items);
      }
      return result;
    },
  };
}
