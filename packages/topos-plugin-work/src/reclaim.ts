/**
 * 孤儿工作项的**判定、回收与留痕**（`topos-work-tree` tasks 5.7）。
 *
 * 判得出孤儿而没人回收，等于盘上永久留着一批写着"进行中"的项——它们既不会自己收尾
 * （持有它们的进程早没了），也拦着别的项推进（`layer-busy` 认的就是 `in_progress`）。
 * **拦住的是谁分两档**（`gates.ts` 的 D4）：没有实例身份的拦**同一层**，带 `ref` 的
 * 拦**那一位**——后者不看层、扫整份索引，因此范围是整个工作区。
 *
 * **判定为什么住在这里**：它此前叫 `orphanJobsOf`、住在 `job.ts`，判据里写死
 * `assignee.kind === 'job'`。而成员与子代理都不是 `job`（两者都是 `ExtensionAssignee`
 * 信封），一条都捞不到——`plugin-team` 的自动派发落地之后这个洞被顶到台前：sidecar 重启
 * 后一条派出去的成员项永久停在 `in_progress`，把**那一位成员**在整个工作区范围内钉死
 * （D4 之后成员项不再占层锁的名额，钉死的因此是人不是层）。判据本身与"这一项
 * 是不是后台作业"无关，只与"它握在别的实例的执行体手里"有关，因此它跟着回收一起住在
 * 孤儿这个主题下，`job.ts` 只管作业的执行机器。
 *
 * 五条本模块自己裁决的规矩，改之前先读：
 *
 *  1. **判定与副作用分开。** `orphanWorkOf` / `planOrphanReclaim` 是纯函数：吃一份已落盘
 *     的工作项，吐一份有序的回收计划，同参两次结论逐字相同。写工作项、掐进程留在
 *     `reclaimOrphanWork`。这与 `cancel-on-cascade.ts` 把判定留在纯函数、副作用留在装饰器
 *     是同一条纪律。
 *
 *  2. **判定只有一处**——`orphanWorkOf` 是那一处，回收这一半**不再补一遍**「持有者非空」
 *     的判断。补上去看着更安全，实则是把同一条判据抄成两份，两份迟早分叉；分叉之后没有
 *     任何用例会变红，而错的那一次是**杀掉一个正在跑的活**。持有者字段缺失时如实记成
 *     "未记"（与 `subagent/registry.ts` 同一写法），不在这里悄悄兜底。
 *
 *  3. **回收记 `failed`，不是 `cancelled`。** 被叫停不是一次失败，反过来也成立：一次
 *     持有者猝死留下的半截活**不是一个决定**，把它记成"已取消"会让失败预算与重试策略
 *     建立在一个假事实上（`job.ts` 里"取消不是失败"的另一面）。
 *
 *  4. **按深度逐条提交，祖先在前，跳过已终态的。** 一个孤儿父项被记成 `failed` 时，终态
 *     不变量会把它的同域后代整棵级联成 `cancelled`；那些后代因此已经了结，再对它们发一次
 *     `update` 必然撞上「终态项必须先 reopen」。**不能合成一次批量提交**：一批里只要有一条
 *     被拒，整批一个字都不落盘（`work/store.ts` 的取舍），于是一个父子同为孤儿的场景会让
 *     两项都留在盘上不动——回收在最需要它的那种现场原地失效。
 *
 *  5. **落盘成功之后才掐进程，且一次拒绝不连坐。** 反过来的话，一次被拒的写入会留下一堆
 *     已经被杀的进程，而树上什么都没变——那是最难排查的一种不一致（与 `cancel-on-cascade.ts`
 *     第 1 条同理）。失败经 `failures` / `onFailure` 显式报出去：一次拒绝不该让剩下十个
 *     孤儿继续挂着，也不该把调用方打死——它多半正在启动，抛出去就是启动失败。
 */
import { isDispatchableAssignee } from './executors.js';
import type { JobManager } from './job.js';
import { isTerminalStatus } from './terminal.js';
import type {
  WorkAssignee,
  WorkId,
  WorkItem,
  WorkRejectionCode,
  WorkStatus,
  WorkStore,
} from './types.js';

/**
 * 孤儿：写着进行中、有执行体握着它、而握着它的不是当前运行时实例。
 *
 * 与压缩锁的孤儿判定同一个形状。**纯函数**，只吃已落盘的工作项——进程重启后重新读盘，
 * 结论逐条相同。
 *
 * **三条判据缺一不可，且第一条是安全线**：
 *
 *  - `isDispatchableAssignee`——只有握在**执行体**手里的项才可能随一个进程一起没了。
 *    `self` 是 agent 自己的循环在推它（重启后接着推得动），`user` 是在等一个人（那个人
 *    还在），把这两档收成 `failed` 是凭空毁掉一件没有出事的活。判据直接问
 *    `executors.ts` 那个唯一原语，不在这里列第二份种类清单。
 *  - 仍在 `in_progress`——终态项没什么好收的（幂等也靠这一条）。
 *  - 记着持有者、且不是当前实例——**没记就不判**（`reclaim.ts` 第 2 条）：判不出来时
 *    猜错的代价是杀掉一个正在干的活。
 */
export function orphanWorkOf(items: readonly WorkItem[], lifecycleId: string): readonly WorkItem[] {
  return items.filter(
    (item) =>
      isDispatchableAssignee(item.assignee) &&
      item.status === 'in_progress' &&
      item.lifecycleId !== undefined &&
      item.lifecycleId !== lifecycleId,
  );
}

/**
 * 留痕里那个**机器可读的标识**。
 *
 * 「这一项是被孤儿回收收走的」要能被机器认出来，而不是靠匹配一句中文——那句话改一次措辞，
 * 所有读取方一起失效（与 `BlockReason` 必须结构化是同一条理由）。`terminalReason` 是
 * `WorkItem` 上唯一一个能承载它的字段，因此标识**嵌在这个字段里**，位置固定在句首。
 */
export const ORPHAN_RECLAIM_MARKER = '[orphan-reclaim]';

/** 持有者字段缺失时的占位。**不参与判定**，只是不让留痕出现一个空洞。 */
const UNRECORDED_HOLDER = '(未记)';

/**
 * 留痕正文：标识 + 原持有者，两样缺一不可。
 *
 * **不按执行者的种类分几句话说**：这句话回答的是"这一项为什么进了终态"，而答案与它当初
 * 派给了作业还是成员逐字无关（都是"握着它的进程没了"）。分成几句只会让读取方去猜措辞，
 * 而"派给谁"本来就写在 `assignee` 上，那才是它该被读到的地方。
 */
export function orphanReclaimReason(holder: string | undefined): string {
  return `${ORPHAN_RECLAIM_MARKER} 持有它的运行时实例 ${holder ?? UNRECORDED_HOLDER} 已结束，该工作项被判定为未完成并放弃`;
}

/** 计划里的一步：回收谁、原持有者是谁、它在树上多深、写什么留痕。 */
export interface OrphanReclaimStep {
  readonly workId: WorkId;
  /** 原持有者的运行时实例标识。 */
  readonly holder: string;
  readonly status: WorkStatus;
  readonly assignee: WorkAssignee;
  readonly attempt?: number | undefined;
  /** 沿 `parentId` 数到根的层数。**排序键**——祖先必须排在后代前面。 */
  readonly depth: number;
  readonly terminalReason: string;
}

/** 一项回收的战果。**如实记实际落到的终态**：被级联收走的那些是 `cancelled`，不是 `failed`。 */
export interface ReclaimedWork {
  readonly workId: WorkId;
  readonly holder?: string | undefined;
  readonly status: WorkStatus;
  /** 它是被父项级联收尾的，而不是本次直接写的。 */
  readonly cascaded: boolean;
}

/** 一项没回收成。**不抛**：一次拒绝不该让剩下的孤儿继续挂着。 */
export interface ReclaimFailure {
  readonly workId: WorkId;
  readonly holder?: string | undefined;
  /** 存储给的拒绝码；写入是抛出来的（而非返回拒绝）时没有这一项，**不许编一个**。 */
  readonly code?: WorkRejectionCode | undefined;
  readonly message: string;
}

export interface OrphanReclaimOutcome {
  readonly reclaimed: readonly ReclaimedWork[];
  readonly failures: readonly ReclaimFailure[];
}

export interface ReclaimOrphanWorkOptions {
  readonly store: WorkStore;
  /** 当前运行时实例标识。孤儿判定靠它。 */
  readonly lifecycleId: string;
  /**
   * 本进程的作业管理器。给了就在落盘之后把对应的在跑作业**真的中止掉**。
   *
   * 孤儿按定义握在别的实例手里，本进程通常掐不到它；但同一个工作项被本进程重新起过
   * （而盘上那条记录还写着旧持有者）时，"只改状态不 abort"就是账上写着结束、CPU 还在烧。
   */
  readonly jobs?: JobManager | undefined;
  /** 失败的显式出口。返回值里也有一份，两者内容相同。 */
  readonly onFailure?: ((failure: ReclaimFailure) => void) | undefined;
}

/** 沿 `parentId` 数到根。`seen` 兜住读回来的坏数据自带的环——在这里死循环会挂住整个进程。 */
function depthOf(index: ReadonlyMap<WorkId, WorkItem>, item: WorkItem): number {
  const seen = new Set<WorkId>([item.id]);
  let depth = 0;
  let cursor = item.parentId;
  while (cursor !== undefined && !seen.has(cursor)) {
    seen.add(cursor);
    depth += 1;
    cursor = index.get(cursor)?.parentId;
  }
  return depth;
}

/**
 * 算出回收计划：**纯函数**，不碰存储、不碰进程。
 *
 * 顺序是**祖先在前**（深度升序，同深度按入参顺序——`sort` 是稳定的），理由见文件头第 4 条。
 */
export function planOrphanReclaim(
  items: readonly WorkItem[],
  lifecycleId: string,
): readonly OrphanReclaimStep[] {
  const index = new Map(items.map((item) => [item.id, item]));
  return orphanWorkOf(items, lifecycleId)
    .map((item) => ({
      workId: item.id,
      holder: item.lifecycleId!,
      status: item.status,
      assignee: item.assignee,
      ...(item.attempt === undefined ? {} : { attempt: item.attempt }),
      depth: depthOf(index, item),
      terminalReason: orphanReclaimReason(item.lifecycleId),
    }))
    .sort((left, right) => left.depth - right.depth);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 写一条回收记录。成功返回 `undefined`，被拒或抛错都如实变成一条失败。 */
async function writeOne(
  store: WorkStore,
  step: OrphanReclaimStep,
): Promise<ReclaimFailure | undefined> {
  const base = {
    workId: step.workId,
    ...(step.holder === undefined ? {} : { holder: step.holder }),
  };
  try {
    const result = await store.apply([
      {
        kind: 'update',
        id: step.workId,
        status: 'failed',
        ifStatus: step.status,
        ifAssignee: step.assignee,
        ifLifecycleId: step.holder ?? null,
        ifAttempt: step.attempt ?? null,
        // 留痕进**自己的字段**，不与任务正文挤在 `detail` 里（`WorkItem.terminalReason`）。
        terminalReason: step.terminalReason,
      },
    ]);
    return result.ok ? undefined : { ...base, code: result.code, message: result.message };
  } catch (error) {
    return { ...base, message: messageOf(error) };
  }
}

/**
 * 回收全部孤儿工作项：写终态、留痕、掐进程。
 *
 * 幂等：回收过的项已经是终态，因而下一次 `orphanWorkOf` 根本不会再捞到它们——
 * 没有孤儿时**一个操作都不发**（连 `apply` 都不调）。
 */
export async function reclaimOrphanWork(
  options: ReclaimOrphanWorkOptions,
): Promise<OrphanReclaimOutcome> {
  const plan = planOrphanReclaim(await options.store.load(), options.lifecycleId);
  const reclaimed: ReclaimedWork[] = [];
  const reclaimedAttempts = new Map<WorkId, WorkItem>();
  const failures: ReclaimFailure[] = [];

  for (const step of plan) {
    // 每一步都重新读盘：上一步的级联可能已经把这一项收走了，而那份事实只有盘上有。
    const current = (await options.store.load()).find((item) => item.id === step.workId);
    if (current === undefined) {
      failures.push({
        workId: step.workId,
        ...(step.holder === undefined ? {} : { holder: step.holder }),
        code: 'not-found',
        message: `工作项 ${step.workId} 在回收途中消失了`,
      });
      continue;
    }
    if (isTerminalStatus(current.status)) {
      // 已被级联收尾：它仍然算这次回收的战果，只是不必也不能再写一次。
      reclaimed.push({
        workId: step.workId,
        ...(step.holder === undefined ? {} : { holder: step.holder }),
        status: current.status,
        cascaded: true,
      });
      reclaimedAttempts.set(step.workId, current);
      continue;
    }
    const failure = await writeOne(options.store, step);
    if (failure !== undefined) {
      failures.push(failure);
      continue;
    }
    reclaimed.push({
      workId: step.workId,
      ...(step.holder === undefined ? {} : { holder: step.holder }),
      status: 'failed',
      cascaded: false,
    });
    reclaimedAttempts.set(step.workId, current);
  }

  // 落盘成功的那些才掐进程（文件头第 5 条）。`cancel` 对不在本进程的作业返回假，
  // 因此重复掐、掐不到都是无害的；掐这个动作本身炸了也只记一条失败。
  for (const entry of reclaimed) {
    try {
      const attempt = reclaimedAttempts.get(entry.workId);
      if (attempt !== undefined) {
        options.jobs?.cancel(attempt);
      }
    } catch (error) {
      failures.push({
        workId: entry.workId,
        ...(entry.holder === undefined ? {} : { holder: entry.holder }),
        message: `中止作业进程失败：${messageOf(error)}`,
      });
    }
  }

  for (const failure of failures) {
    options.onFailure?.(failure);
  }
  return { reclaimed, failures };
}
