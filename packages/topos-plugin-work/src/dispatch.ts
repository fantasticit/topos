/**
 * 工作项一进「进行中」，就把它交给对应的执行体。
 *
 * ## 为什么包在 `WorkStore` 外面
 *
 * 与 `work-publish.ts` 同一条理由：写工作项的入口不止一个（四个 `work_*` 工具、
 * 流程实例化、子代理账本、作业收尾），挂在工具上就得挂好几遍，而漏掉的那一遍
 * 不会有任何现象——只是某一类项安静地不跑。`WorkStore.apply` 是所有写入的唯一出口。
 *
 * **两层分开包，不合成一层**：发帧是"让界面看得见"，派活是"让它真的跑"。合在一起的话，
 * 一次发帧失败会连坐派活（或反过来），而两者的正确收场方向相反——帧丢了只是界面少更新
 * 一次，活没派出去是一条项永远停在进行中。
 *
 * ## 判据是「这一次进入」，不是「落盘之后是什么状态」
 *
 * 三种情况必须分得开，而按最终状态判的写法三种都判错：
 *
 *  1. **`create` 出来就是 `in_progress` 的项不派。** 子代理的项由
 *     `subagent/registry.ts` 直接建成进行中——那一刻它**已经在跑**，再派一次就是起两次。
 *  2. **本来就在进行中的项，再更新一次不派。** 树允许对进行中的项改标题（闸门只在
 *     "进入"那一刻判），而那次更新不是一次进入。
 *  3. **被拒的操作一个都不派。** 那次什么都没落盘，而起进程是不可回滚的——
 *     与 `cancel-on-cascade.ts` 第 1 条对称。
 *
 * 因此这里要拿到**改之前**那一份。多一次读：正确性比省一次读值钱，而这条路只在
 * 这一批操作里真的含"推进到进行中"时才走。
 */
import type { WorkExecutorRegistry } from './executors.js';
import type { WorkApplyResult, WorkId, WorkItem, WorkOperation, WorkStore } from './types.js';

export interface DispatchingStoreOptions {
  readonly store: WorkStore;
  readonly registry: WorkExecutorRegistry;
}

/** 这一批操作里有没有"把某一项推进到进行中"。没有就不必去读改之前那一份。 */
function entryTargets(operations: readonly WorkOperation[]): readonly WorkId[] {
  return operations
    .filter(
      (operation): operation is Extract<WorkOperation, { kind: 'update' }> =>
        operation.kind === 'update' && operation.status === 'in_progress',
    )
    .map((operation) => operation.id);
}

/** 显式把一条正在运行的项置为取消，也必须通知启动它的执行体。 */
function cancellationTargets(operations: readonly WorkOperation[]): readonly WorkId[] {
  return operations
    .filter(
      (operation): operation is Extract<WorkOperation, { kind: 'update' }> =>
        operation.kind === 'update' && operation.status === 'cancelled',
    )
    .map((operation) => operation.id);
}

/**
 * 真的**进入**了进行中的那些项。
 *
 * 「改之前不是进行中」这一半来自 `before`，「改之后是进行中」那一半来自落盘结果——
 * 只看其中一半都会误判：只看前者会把一次被拒的操作算进去，只看后者会把改标题算进去。
 */
function entered(
  before: ReadonlyMap<WorkId, WorkItem['status']>,
  after: readonly WorkItem[],
  targets: readonly WorkId[],
): readonly WorkItem[] {
  const wanted = new Set(targets);
  return after.filter(
    (item) =>
      wanted.has(item.id) && item.status === 'in_progress' && before.get(item.id) !== 'in_progress',
  );
}

export function dispatchingWorkStore(options: DispatchingStoreOptions): WorkStore {
  return {
    load(): Promise<readonly WorkItem[]> {
      return options.store.load();
    },
    async apply(operations): Promise<WorkApplyResult> {
      const targets = entryTargets(operations);
      const cancellations = cancellationTargets(operations);
      const observed = [...new Set([...targets, ...cancellations])];
      const before =
        observed.length === 0
          ? new Map<WorkId, WorkItem['status']>()
          : new Map(
              (await options.store.load())
                .filter((item) => observed.includes(item.id))
                .map((item) => [item.id, item.status]),
            );

      const result = await options.store.apply(operations);
      if (!result.ok) {
        return result;
      }
      /*
       * **先掐、后派**：显式取消或级联收尾的项都先停下，再启动刚进入进行中的项。
       * 反过来排的话，一个刚起的进程会排在一串 `cancel` 后面等着。
       */
      await cancelExplicit(options, result, before, cancellations);
      await cancelCascaded(options, result);
      if (targets.length === 0) {
        return result;
      }
      /*
       * **派活排在落盘之后**，且**不因为派活失败而改写落盘结果**：那次写入是成功的，
       * 而"没人跑它"由注册表的停摆出口报出去（它是必填的）。把两者合并成一个结果，
       * 调用方就再也分不清"没写进去"和"写进去了但没人跑"——而这两件事的出路完全不同。
       */
      for (const item of entered(before, result.items, targets)) {
        await options.registry.dispatch(item);
      }
      return result;
    },
  };
}

async function cancelExplicit(
  options: DispatchingStoreOptions,
  result: Extract<WorkApplyResult, { ok: true }>,
  before: ReadonlyMap<WorkId, WorkItem['status']>,
  targets: readonly WorkId[],
): Promise<void> {
  if (targets.length === 0) {
    return;
  }
  const wanted = new Set(targets);
  for (const item of result.items) {
    if (
      wanted.has(item.id) &&
      before.get(item.id) === 'in_progress' &&
      item.status === 'cancelled'
    ) {
      await options.registry.cancel(item, item.terminalReason ?? '工作项已取消');
    }
  }
}

/**
 * 被**级联收尾**的那些项，把它们在跑的东西真的掐掉。
 *
 * 这一段替掉的是 `work/cancel-on-cascade.ts`——那份装饰器只认 `assignee.kind === 'job'`、
 * 只掐得动一个 `JobManager`，全仓零生产调用者；D5 把 `subagent` / `member` 换成信封之后，
 * 它连"形状对不对"这一关都过不了（成员被级联收尾时它一个字都做不了）。现在由执行体
 * 注册表统一回答，`job` / `topos.subagent` / `topos.team.member` 三种一视同仁。
 *
 * 三条取舍一字未改，从那份装饰器逐条搬过来：
 *
 *  1. **落盘成功之后才掐。** 反过来的话，一次被拒的操作会留下一堆已经被杀的进程，
 *     而树上什么都没变——那是最难排查的一种不一致。
 *  2. **本函数只认 `cascaded`，不认 `changed`。** 显式取消由上面的 `cancelExplicit`
 *     根据原操作与变更前状态处理；两类集合不能混用，否则普通改标题也会误杀执行体。
 *  3. **掐不掉不让写入失败。** 写入已经成功了，此刻抛错只会让调用方以为整批没生效，
 *     从而重试一次已经落盘的操作。失败经注册表的 `onCancelFailed` 如实报出去。
 */
async function cancelCascaded(
  options: DispatchingStoreOptions,
  result: Extract<WorkApplyResult, { ok: true }>,
): Promise<void> {
  const cascaded = result.cascaded ?? [];
  if (cascaded.length === 0) {
    return;
  }
  const byId = new Map(result.items.map((item) => [item.id, item]));
  for (const workId of cascaded) {
    const item = byId.get(workId);
    if (item !== undefined) {
      await options.registry.cancel(item, item.terminalReason ?? '被级联收尾');
    }
  }
}
