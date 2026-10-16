/**
 * 子代理的**生命周期账本**：谁在飞、深度多少、谁能掐、掐完什么终态、崩了怎么交代、
 * 重启后怎么认孤儿。
 *
 * 与后台作业（`work/job.ts`）是同一副骨架，理由也是同一条：没有生命周期管理的子代理
 * 就是一批无法枚举、无法取消、崩溃即丢失的僵尸。四件事一件都不能少——
 * **起得来、数得清、杀得掉、死了有交代**。
 *
 * 三条边界：
 *
 *  1. **不造第二棵树**。持久记录就是派发键为 `SUBAGENT_ASSIGNEE_KIND` 的工作项
 *     （见 `topos-subagent/proposal.md` 的「状态」节）。于是「枚举整棵后代树」与
 *     「深度上限」两条从父子链免费得到，且**枚举天然从存储读**——进程内的 Map 只是
 *     "本进程还握着谁的把手"，不是账本。
 *  2. **本模块不驱动执行**。起子会话、跑循环是主持人（§5）的活，这里只吃一个注入的
 *     启动函数，拿它给的 `done` 与 `abort`。换成"向别处委托一轮对话"，本文件一行不改。
 *  3. **本模块不投递报告**。报告怎么进父代理的上下文是 `subagent/report.ts` 的裁量，
 *     这里只把结局交出去（`onSettled`）。
 */
import type { ExpertName } from '@topos/core';
import {
  sameWorkAssignee,
  WorkError,
  type WorkId,
  type WorkItem,
  type WorkOperation,
  type WorkScope,
  type WorkStatus,
  type WorkStore,
} from '@topos/plugin-work';

import {
  DEFAULT_MAX_SUBAGENT_DEPTH,
  INTERRUPT_AUTHORITIES,
  SubagentError,
  type InterruptAuthority,
  type RunningSubagent,
  type SubagentId,
  type SubagentReport,
  type SubagentSeam,
  type SubagentSpec,
  type SubagentStatus,
  subagentAssignee,
  subagentParamsOf,
} from './types.js';
import { sameInFlightAttempt, subagentTaskOf } from './work-attempt.js';

/**
 * 一次启动的把手。`abort` 必须**真的把它停掉**，不是把记录标一下。
 *
 * 这里从前还有一个可选的 `ask`（可续形态的追问通道）。**产线唯一的启动器从来没给过它**，
 * 于是那条路径必然落到「本进程里没有这个子代理的会话」——删了，连同形态本身。
 */
export interface SubagentLaunch {
  readonly done: Promise<SubagentLaunchOutcome>;
  abort(reason?: string): void;
}

export type SubagentLaunchOutcome =
  | { readonly ok: true; readonly summary: string; readonly locator?: string | undefined }
  | { readonly ok: false; readonly reason: string; readonly summary?: string | undefined };

export type SubagentLauncher = (spec: SubagentSpec) => SubagentLaunch;

/**
 * 账本上的一条子代理记录。**不是 `RunningSubagent`**：后者带 `startedAt`，而工作项没有
 * 时间戳字段，重启后那个值根本恢复不出来。宁可不给，也不要给一个重启后就变成谎话的值。
 */
export interface SubagentRecord {
  readonly id: SubagentId;
  readonly parentId?: WorkId | undefined;
  readonly expert: ExpertName;
  readonly status: SubagentStatus;
  /** 工作项那一侧的原值。`pending` / `blocked` 都并入 `running`（"尚未收尾"），此处不丢。 */
  readonly workStatus: WorkStatus;
  readonly depth: number;
  readonly task: string;
  readonly reason?: string | undefined;
  /** 持有它的运行时实例。**没记就是没记**——判不出孤儿时不许猜。 */
  readonly lifecycleId?: string | undefined;
  readonly orphan: boolean;
}

export interface SubagentRegistryOptions {
  readonly store: WorkStore;
  readonly launch: SubagentLauncher;
  /** 当前运行时实例标识。孤儿判定靠它。 */
  readonly lifecycleId: string;
  readonly maxDepth?: number | undefined;
  /**
   * 本账本所在那次运行**自己**在子代理链上的深度（主运行为 0）。派生会话各有各的工作项树，
   * 沿父链只数得到本会话里的祖先，跨会话的那几层由它补上。
   */
  readonly baseDepth?: number | undefined;
  /** 谁有权中断。缺省父代理与用户都有权（`INTERRUPT_AUTHORITIES` 的全集）。 */
  readonly authorities?: readonly InterruptAuthority[] | undefined;
  /** 中断后等它自行收尾的宽限期。到点仍不收尾就强制记终态。 */
  readonly interruptGraceMs?: number | undefined;
  /** 子代理工作项的作用域。缺省会话级。 */
  readonly scope?: WorkScope | undefined;
  /**
   * 结局出口。**账本只管把结论交出去，交出去之后怎么走不归它管**——
   * 今天唯一的下家是 `suite.ts` 里那个收件箱，而它一律静默（`report.ts` 第一条纪律）。
   */
  readonly onSettled?: ((report: SubagentReport) => void | Promise<void>) | undefined;
  readonly now?: (() => number) | undefined;
}

export interface SubagentRegistry extends SubagentSeam {
  /**
   * 接手一条已经在树上、已经进入进行中的专家项并把它跑起来（见 `adoptOne`）。
   * 起不来就抛，工作项由调用方收场。
   */
  adopt(item: WorkItem): Promise<RunningSubagent>;
  /** 本进程还握着把手的那些。**枚举账本请用 `descendants`**。 */
  list(): readonly RunningSubagent[];
  /** 仅当当前进程持有的正是这一次权威执行尝试时为真。 */
  isRunning(item: WorkItem): boolean;
  /**
   * 挡住调用方，直到点名的那些（不给就是当前在飞的全部）都不在飞了。返回**等过谁**。
   *
   * 为什么需要它：`start` 是发射后不管的，而报告在父循环的下一步步首才投递。父代理
   * 手头没有别的活时会直接收尾——运行结束了、专家还在跑、报告没有地方可去。
   *
   * **不设人造超时**：子代理自己有轮数预算，运行收尾还会 `interruptAll`，两条路都
   * 会让这里的等待解开。再叠一个墙钟只会多一种说不清的收场。
   */
  waitFor(ids?: readonly SubagentId[]): Promise<readonly SubagentId[]>;
  /** 从存储读整棵后代树；不给根就是全部子代理记录。 */
  descendants(rootId?: WorkId): Promise<readonly SubagentRecord[]>;
  depthOf(id: SubagentId): Promise<number>;
  /**
   * 判得出的孤儿（**只读**）。
   *
   * **本包不回收它们**：回收是 `plugin-work` 的 `reclaimOrphanWork` 的活，起跑前由
   * `workAgentExtension` 跑一遍，子代理项（`extension` 信封 + 建项时盖的 `lifecycleId`）
   * 落在它的判据里。此处从前另有一个 `reapOrphans`，判据与那边逐字同形而**零生产调用者**，
   * 两份判定迟早分叉，已删——证据见 `test/registry.test.ts` 的「孤儿」一节：那几条走的是
   * `reclaimOrphanWork`，不碰本包任何方法。
   */
  orphans(): Promise<readonly SubagentRecord[]>;
  /** 全部中断（运行收尾时用）。 */
  interruptAll(by: InterruptAuthority, reason?: string): Promise<readonly SubagentId[]>;
}

export const DEFAULT_INTERRUPT_GRACE_MS = 5_000;
const TITLE_LIMIT = 120;

const STATUS_TO_WORK: Record<Exclude<SubagentStatus, 'running'>, WorkStatus> = {
  completed: 'done',
  failed: 'failed',
  /** **`cancelled` 而不是 `failed`**：被叫停不是一次失败（与作业同规矩）。 */
  interrupted: 'cancelled',
};

// ── 纯函数 ────────────────────────────────────────────────────────────────

function statusOf(status: WorkStatus): SubagentStatus {
  switch (status) {
    case 'done':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'interrupted';
    default:
      // `pending` / `blocked` / `in_progress` 都是"尚未收尾"。原值留在 `workStatus` 里。
      return 'running';
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function titleOf(expert: ExpertName, task: string): string {
  const body = `子代理 ${expert}：${(task.split('\n')[0] ?? '').trim()}`;
  return body.length > TITLE_LIMIT ? `${body.slice(0, TITLE_LIMIT - 1)}…` : body;
}

/** 沿父链数**子代理祖先**的个数。`self` 类工作项不算——模型把待办分成三层，不该消耗子代理预算。 */
function chainDepth(index: ReadonlyMap<WorkId, WorkItem>, from: WorkId | undefined): number {
  const seen = new Set<WorkId>();
  let depth = 0;
  let cursor = from;
  while (cursor !== undefined && !seen.has(cursor)) {
    seen.add(cursor);
    const item = index.get(cursor);
    if (item === undefined) {
      break;
    }
    if (subagentParamsOf(item.assignee) !== undefined) {
      depth += 1;
    }
    cursor = item.parentId;
  }
  return depth;
}

function toRecord(
  item: WorkItem,
  index: ReadonlyMap<WorkId, WorkItem>,
  ctx: Pick<Ctx, 'lifecycleId' | 'baseDepth'>,
): SubagentRecord | undefined {
  const { lifecycleId } = ctx;
  const params = subagentParamsOf(item.assignee);
  if (params === undefined) {
    return undefined;
  }
  return {
    id: item.id,
    ...(item.parentId === undefined ? {} : { parentId: item.parentId }),
    expert: params.expert,
    status: statusOf(item.status),
    workStatus: item.status,
    depth: ctx.baseDepth + chainDepth(index, item.id),
    // 任务正文与收尾原因各占**自己的字段**：从前两者挤在 `detail` 里靠分隔符切，
    // 改一次分隔符文案，所有读取方一起失效。
    task: item.detail ?? '',
    ...(item.terminalReason === undefined ? {} : { reason: item.terminalReason }),
    ...(item.lifecycleId === undefined ? {} : { lifecycleId: item.lifecycleId }),
    orphan:
      item.status === 'in_progress' &&
      item.lifecycleId !== undefined &&
      item.lifecycleId !== lifecycleId,
  };
}

function under(records: readonly SubagentRecord[], rootId: WorkId): readonly SubagentRecord[] {
  const parents = new Map(records.map((record) => [record.id, record.parentId]));
  const isUnder = (id: WorkId): boolean => {
    const seen = new Set<WorkId>([id]);
    let cursor = parents.get(id);
    while (cursor !== undefined && !seen.has(cursor)) {
      if (cursor === rootId) {
        return true;
      }
      seen.add(cursor);
      cursor = parents.get(cursor);
    }
    return false;
  };
  return records.filter((record) => isUnder(record.id));
}

/** 等一个 promise，超时就返回 false。**必须清掉定时器**，否则进程退不出去。 */
async function within(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// ── 内部状态 ──────────────────────────────────────────────────────────────

interface Entry {
  readonly running: RunningSubagent;
  readonly launch: SubagentLaunch;
  readonly task: string;
  readonly attempt: WorkItem;
  interrupted: boolean;
  interruptReason?: string | undefined;
  /**
   * **谁掐的**。中断方没给理由时，兜底那句话要靠它说清是用户按了停止、还是主理人
   * 自己撤回了这次派活——两件事的下一步完全不同，而从前它们共用一句「被有权方中断」
   * （「有权方」是本仓编排权的内部概念，不是用户读得懂的词）。
   */
  interruptBy?: InterruptAuthority | undefined;
  settlement: Promise<void> | undefined;
  finished: Promise<void>;
}

interface Ctx {
  readonly store: WorkStore;
  readonly launch: SubagentLauncher;
  readonly lifecycleId: string;
  readonly maxDepth: number;
  readonly baseDepth: number;
  readonly graceMs: number;
  readonly scope: WorkScope;
  readonly now: () => number;
  readonly authorities: ReadonlySet<string>;
  readonly running: Map<SubagentId, Entry>;
  /**
   * 等着「有人收尾」的那些。收尾时全部唤醒，唤醒者再自己判断该不该继续等。
   *
   * **不是每个 id 一个 promise**：等待方可能点名一批，也可能等全部，而收尾的是
   * 单个——一次广播加一次重新判断比维护一张 id → 等待者表简单得多，也不会漏。
   */
  readonly waiters: Set<() => void>;
  readonly onSettled?: ((report: SubagentReport) => void | Promise<void>) | undefined;
}

/** 有人收尾了：唤醒所有等待者。**先清空再唤醒**，否则重新入队的那些会被当场清掉。 */
function wakeWaiters(ctx: Ctx): void {
  const waiting = [...ctx.waiters];
  ctx.waiters.clear();
  for (const wake of waiting) {
    wake();
  }
}

async function commit(
  ctx: Ctx,
  operations: readonly WorkOperation[],
): Promise<readonly WorkItem[]> {
  const result = await ctx.store.apply(operations);
  if (!result.ok) {
    // 原样抬出树那一侧的码与文案：它已经说清了是谁占着位置、该去标哪个字段。
    // 在这里翻译一遍只会让同一件事有两种说法。
    throw new WorkError(result.code, result.message);
  }
  return result.items;
}

async function readRecords(ctx: Ctx): Promise<readonly SubagentRecord[]> {
  const items = await ctx.store.load();
  const index = new Map(items.map((item) => [item.id, item]));
  const records: SubagentRecord[] = [];
  for (const item of items) {
    const record = toRecord(item, index, ctx);
    if (record !== undefined) {
      records.push(record);
    }
  }
  return records;
}

async function findRecord(ctx: Ctx, id: SubagentId): Promise<SubagentRecord> {
  const record = (await readRecords(ctx)).find((current) => current.id === id);
  if (record === undefined) {
    throw new SubagentError('subagent-not-found', `没有子代理 ${id}`);
  }
  return record;
}

function terminalOf(
  entry: Entry,
  outcome: SubagentLaunchOutcome,
): Exclude<SubagentStatus, 'running'> {
  if (entry.interrupted) {
    return 'interrupted';
  }
  return outcome.ok ? 'completed' : 'failed';
}

/**
 * 中断方没给理由时，兜底那句话。
 *
 * 「被有权方中断」里的**「有权方」是本仓编排权的内部概念**（`INTERRUPT_AUTHORITIES`
 * 那两个值），用户没有任何办法知道它指谁。这句话现在会随失败原因上屏
 * （`transcript-subagent.ts` → `ProcessCard`），所以它必须说得出到底是谁掐的。
 *
 * `by` 缺席只可能是记账在 `interruptOne` 之外被改过——那时说一句中性的实话，
 * 别硬猜一个执行者。
 */
function interruptTextOf(by: InterruptAuthority | undefined): string {
  if (by === 'user') {
    return '已被用户中断';
  }
  return by === 'parent' ? '已被主理人中断' : '已被中断（未记录中断方）';
}

function settleReason(
  entry: Entry,
  outcome: SubagentLaunchOutcome,
  forced: boolean,
  graceMs: number,
): string | undefined {
  if (entry.interrupted) {
    const base = entry.interruptReason ?? interruptTextOf(entry.interruptBy);
    return forced ? `${base}；中断后未在 ${graceMs}ms 宽限期内自行收尾，已强制记为终态` : base;
  }
  return outcome.ok ? undefined : outcome.reason;
}

function settleEntry(
  ctx: Ctx,
  entry: Entry,
  outcome: SubagentLaunchOutcome,
  forced = false,
): Promise<void> {
  // 重入者等待同一份持久化与报告，不把“已开始收尾”误当成“已经完成”。
  entry.settlement ??= commitSettlement(ctx, entry, outcome, forced);
  return entry.settlement;
}

async function commitSettlement(
  ctx: Ctx,
  entry: Entry,
  outcome: SubagentLaunchOutcome,
  forced: boolean,
): Promise<void> {
  const status = terminalOf(entry, outcome);
  const reason = settleReason(entry, outcome, forced, ctx.graceMs);
  try {
    await commit(ctx, [
      {
        kind: 'update',
        id: entry.running.id,
        status: STATUS_TO_WORK[status],
        ifStatus: 'in_progress',
        ifAssignee: entry.attempt.assignee,
        ifLifecycleId: entry.attempt.lifecycleId ?? null,
        ifAttempt: entry.attempt.attempt ?? null,
        // 收尾原因进**自己的字段**，不与任务正文挤在 `detail` 里（`WorkItem.terminalReason`）。
        ...(reason === undefined ? {} : { terminalReason: reason }),
      },
    ]);
    await ctx.onSettled?.({
      id: entry.running.id,
      // 专家名跟着结局一起交出去：它与开始那张卡上的身份章是**同一个值**
      // （都来自 `spec.expert`），落盘那一侧因此不必再去别处查一遍。
      expert: entry.running.expert,
      status,
      summary: outcome.summary ?? '',
      ...(outcome.ok && outcome.locator !== undefined ? { locator: outcome.locator } : {}),
      ...(reason === undefined ? {} : { reason }),
    });
  } finally {
    /*
     * **划掉与唤醒都排在结局登记之后，且顺序不能反。**
     *
     * 唤醒曾经排在前面，理由是"等待方要的只是这个人不在飞了"。那个理由是错的：
     * 等待方随后要做的事恰恰是**读结局**——运行收尾时先 `waitFor()` 再排空收件箱，
     * 而收件箱是由 `onSettled` 填的。早唤醒一步，排空的就是一个空盒子
     * （实测：等完了、收件箱 0 条、报告丢失）。
     *
     * 只把唤醒挪后**挡不住并发那一半**：`running.delete` 当时还留在一进门的位置，
     * 于是两个人同一拍回来时，各自先把自己从名单上划掉，等待方一看"没人在飞了"
     * 压根不进等待循环——第二份结局还没写下就返回了（实测：`settled` 只有一条）。
     * 「谁还在飞」必须在这个人**彻底收完**之前一直为真，而重入共享 `entry.settlement`。
     *
     * 放进 `finally`：`onSettled` 抛了也必须划掉并唤醒，否则等待方永远挂着。
     */
    ctx.running.delete(entry.running.id);
    wakeWaiters(ctx);
  }
}

// ── 两个动作 ──────────────────────────────────────────────────────────────

async function depthFor(
  ctx: Ctx,
  spec: SubagentSpec,
  loaded?: readonly WorkItem[],
): Promise<number> {
  const items = loaded ?? (await ctx.store.load());
  const depth =
    ctx.baseDepth + chainDepth(new Map(items.map((item) => [item.id, item])), spec.parentId) + 1;
  if (depth > ctx.maxDepth) {
    throw new SubagentError(
      'depth-exceeded',
      `子代理 ${spec.id} 的嵌套深度会达到 ${depth}，超过上限 ${ctx.maxDepth}；` +
        `改由当前这一层自己做，或把工作拆到更浅的位置`,
    );
  }
  return depth;
}

async function startOne(ctx: Ctx, spec: SubagentSpec): Promise<RunningSubagent> {
  const depth = await depthFor(ctx, spec);
  const item: WorkItem = {
    id: spec.id,
    ...(spec.parentId === undefined ? {} : { parentId: spec.parentId }),
    title: titleOf(spec.expert, spec.task),
    detail: spec.task,
    status: 'in_progress',
    scope: ctx.scope,
    assignee: subagentAssignee(spec.expert),
    origin: { kind: 'model' },
    // 记下持有者：没有它，一条重启后仍写着"进行中"的记录没有任何办法自证。
    lifecycleId: ctx.lifecycleId,
    // 重发链**结构化地**落在工作项上，供工具面数次数。账本自己不读它。
    ...(spec.retryOf === undefined ? {} : { retryOf: spec.retryOf }),
  };
  const created = (await commit(ctx, [{ kind: 'create', item }])).find(
    (current) => current.id === item.id,
  );
  if (created === undefined) {
    throw new Error(`子代理 ${spec.id} 的工作项创建后无法读取。`);
  }

  let handle: SubagentLaunch;
  try {
    handle = ctx.launch(spec);
  } catch (error) {
    // 起不来也要有交代：不给的话这一项会永远停在进行中，而它从来没跑起来过。
    await commit(ctx, [
      {
        kind: 'update',
        id: spec.id,
        status: 'failed',
        ifStatus: 'in_progress',
        ifAssignee: created.assignee,
        ifLifecycleId: created.lifecycleId ?? null,
        ifAttempt: created.attempt ?? null,
        terminalReason: `子代理没能启动：${messageOf(error)}`,
      },
    ]);
    throw error;
  }
  return track(ctx, spec, created, depth, handle);
}

/**
 * 把一次已经起来的执行记上账：在飞名单、收尾回调。`startOne` 与 `adoptOne` 共用这一份，
 * 两条路的差别只在「工作项是谁建的」，起来之后的账一模一样。
 */
function track(
  ctx: Ctx,
  spec: SubagentSpec,
  attempt: WorkItem,
  depth: number,
  handle: SubagentLaunch,
): RunningSubagent {
  const info: RunningSubagent = {
    id: spec.id,
    expert: spec.expert,
    startedAt: ctx.now(),
    depth,
  };
  const entry: Entry = {
    running: info,
    launch: handle,
    task: spec.task,
    attempt,
    interrupted: false,
    settlement: undefined,
    finished: Promise.resolve(),
  };
  ctx.running.set(spec.id, entry);
  // **不 await**：起子代理这件事本身要立刻返回。
  entry.finished = handle.done.then(
    (outcome) => settleEntry(ctx, entry, outcome),
    (error: unknown) =>
      settleEntry(ctx, entry, {
        ok: false,
        reason: `专家执行时出错：${messageOf(error)}。本次执行没有产出结果。`,
      }),
  );
  // 后台启动不等待结算；观察拒绝以免退出进程，原 Promise 仍向中断调用者传播错误。
  void entry.finished.catch(() => undefined);
  return info;
}

/**
 * **接手一条别人推进到进行中的专家项**（流程里 `[专家:x]` 那一步）。
 *
 * 与 `startOne` 的差别只有一条：工作项不是本账本建的，它已经在树上、已经是进行中
 * （派发层只在「这一次进入」时调到这里，`dispatch.ts`）。所以这里**不建项、不写盘**，
 * 只把执行起起来、记上同一本账——收尾、中断、等待、孤儿判定与 `subagent_start` 那条
 * 路逐字相同。
 *
 * **起不来就抛**，不自己写 `failed`：调用方是执行体注册表，它把这一下报成
 * `start-failed`，由通用回滚按 CAS 落终态（`stalled-dispatch.ts`）。这里再写一次就是
 * 同一条结局两个写入者。
 */
async function adoptOne(ctx: Ctx, item: WorkItem): Promise<RunningSubagent> {
  const params = subagentParamsOf(item.assignee);
  if (params === undefined || item.status !== 'in_progress') {
    throw new Error(`工作项 ${item.id} 不是一条进行中的专家项，无法交给专家执行。`);
  }
  if (ctx.running.has(item.id)) {
    throw new Error(`工作项 ${item.id} 已经有专家在执行，不会重复派出。`);
  }
  /*
   * **起之前重读一次权威状态**：调用方从推进到这里之间可能等过用户确认，那段时间里
   * 这一项可能已被取消或重开。照旧值起的话，专家会替一条已经不存在的执行尝试白跑一趟
   * （收尾那次 CAS 会拒，但活已经干了）。
   */
  const items = await ctx.store.load();
  const current = items.find((entry) => entry.id === item.id);
  if (!sameInFlightAttempt(current, item)) {
    throw new Error(`工作项 ${item.id} 的状态已变化，本次不再派出专家。`);
  }
  const spec: SubagentSpec = {
    id: item.id,
    expert: params.expert,
    task: subagentTaskOf(item),
    ...(item.parentId === undefined ? {} : { parentId: item.parentId }),
  };
  const depth = await depthFor(ctx, spec, items);
  return track(ctx, spec, item, depth, ctx.launch(spec));
}

async function interruptOne(
  ctx: Ctx,
  id: SubagentId,
  by: InterruptAuthority,
  reason?: string,
): Promise<boolean> {
  // 权限先判：无权方连"这个子代理是不是已经跑完了"都不该探得到。
  if (!ctx.authorities.has(by)) {
    throw new SubagentError(
      'interrupt-forbidden',
      `${String(by)} 无权中断子代理 ${id}；本运行时允许的中断方是 ${[...ctx.authorities].join(' / ')}`,
    );
  }
  const entry = ctx.running.get(id);
  if (entry === undefined) {
    // 不在本进程手里：先确认它确实存在——返回假会把"打错标识"与"它刚好跑完了"
    // 混成同一件事，而模型只有前一种情况能自救。
    await findRecord(ctx, id);
    // 已收尾：**幂等的假，不是错误**。"用户按下停止"与"它刚好跑完"是一次正常竞态，
    // 两边都没做错事。在飞但把手不在本进程（孤儿）也返回假——本进程掐不到它，
    // 报真就是撒谎；那是 `reapOrphans` 的活。
    return false;
  }
  entry.interrupted = true;
  entry.interruptReason = reason;
  entry.interruptBy = by;
  entry.launch.abort(reason);
  if (!(await within(entry.finished, ctx.graceMs))) {
    await settleEntry(ctx, entry, { ok: false, reason: reason ?? interruptTextOf(by) }, true);
  }
  return true;
}

/*
 * 这里从前还有第三个动作 `askOne`（向可续子代理追问）。**整个删了**——它必然落到
 * 「本进程里没有这个子代理的会话」这句错话上，因为产线唯一的启动器压根不给 `ask`。
 *
 * 它是 `not-continuable` 与 `already-terminal` 这两个码**唯一**的抛出点，因此两个码
 * 跟着一起从 `SUBAGENT_ERROR_CODES` 上删掉。留下的三个各有活的抛出点
 * （`depth-exceeded` 在 `startOne`、`subagent-not-found` 在 `findRecord`、
 * `interrupt-forbidden` 在 `interruptOne`）。
 */

export function createSubagentRegistry(options: SubagentRegistryOptions): SubagentRegistry {
  const ctx: Ctx = {
    store: options.store,
    launch: options.launch,
    lifecycleId: options.lifecycleId,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_SUBAGENT_DEPTH,
    baseDepth: options.baseDepth ?? 0,
    graceMs: options.interruptGraceMs ?? DEFAULT_INTERRUPT_GRACE_MS,
    scope: options.scope ?? 'session',
    now: options.now ?? ((): number => Date.now()),
    authorities: new Set<string>(options.authorities ?? INTERRUPT_AUTHORITIES),
    running: new Map<SubagentId, Entry>(),
    waiters: new Set<() => void>(),
    onSettled: options.onSettled,
  };

  return Object.freeze({
    start: (spec: SubagentSpec): Promise<RunningSubagent> => startOne(ctx, spec),
    adopt: (item: WorkItem): Promise<RunningSubagent> => adoptOne(ctx, item),
    interrupt: (id: SubagentId, by: InterruptAuthority, reason?: string): Promise<boolean> =>
      interruptOne(ctx, id, by, reason),

    list(): readonly RunningSubagent[] {
      return [...ctx.running.values()].map((entry) => entry.running);
    },

    isRunning(item: WorkItem): boolean {
      const current = ctx.running.get(item.id)?.attempt;
      return (
        current !== undefined &&
        current.lifecycleId === item.lifecycleId &&
        current.attempt === item.attempt &&
        sameWorkAssignee(current.assignee, item.assignee)
      );
    },

    async waitFor(ids?: readonly SubagentId[]): Promise<readonly SubagentId[]> {
      const stillFlying = (): SubagentId[] =>
        [...ctx.running.keys()].filter((id) => ids === undefined || ids.includes(id));
      const awaited = stillFlying();
      while (stillFlying().length > 0) {
        await new Promise<void>((resolve) => ctx.waiters.add(resolve));
      }
      return awaited;
    },

    async descendants(rootId?: WorkId): Promise<readonly SubagentRecord[]> {
      const records = await readRecords(ctx);
      return rootId === undefined ? records : under(records, rootId);
    },

    async depthOf(id: SubagentId): Promise<number> {
      return (await findRecord(ctx, id)).depth;
    },

    async orphans(): Promise<readonly SubagentRecord[]> {
      return (await readRecords(ctx)).filter((record) => record.orphan);
    },

    async interruptAll(by: InterruptAuthority, reason?: string): Promise<readonly SubagentId[]> {
      const stopped: SubagentId[] = [];
      for (const id of [...ctx.running.keys()]) {
        if (await interruptOne(ctx, id, by, reason)) {
          stopped.push(id);
        }
      }
      return stopped;
    },
  });
}
