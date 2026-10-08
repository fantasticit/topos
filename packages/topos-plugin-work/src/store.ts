/**
 * 工作项的落点：**两条流，一个标识**。
 *
 * 会话作用域的项落**会话自己的事件流**（`<sid>/events-*.jsonl`），工作区作用域的项落
 * `<ws>/work/*.jsonl`（design §2 的 `AGENT_HOME` 布局里只有这两个地方，没有第三处）。
 * 两条流都经 `EventStore` 接缝——本目录不许碰 `node:fs`（design D4）。
 *
 * 四条形状上的决定，都不是随手定的：
 *
 * 1. **本模块不认识业务不变量**。"应用一次操作"是注入进来的（`work/tree.ts` 的形状）。
 *    持久化认识不变量，就等于同一套规则有两份实现，而两份实现迟早会分叉。
 *
 * 2. **两条流合起来折叠一次，不是各折各的**。会话作用域的项允许挂在工作区作用域的项
 *    下面（反过来才被 `scope-mismatch` 挡住），因此单独折叠一条流会在"父项在另一条流里"
 *    时报 `parent-missing`。归并的全序键是记录自带的 `order`，不是墙上时钟——
 *    时钟会回拨，而回拨一次就意味着重启前后折出两棵不同的树。
 *
 * 3. **作用域迁移写两条记录，而不是搬家**：迁出流记一条 `rescope`（那条流的折叠因此
 *    知道这一项走了），迁入流记一条**结转**（carry-over，带着迁移时刻的完整状态）。
 *    这样"提升作用域不需要重建"才在**跨会话**这一侧真正成立：别的会话看不见 A 的会话流，
 *    只有结转记录能让它拿到这一项，而标识全程没变。原会话再读时结转是个空操作
 *    （标识已在），于是同一项不会变成两项。
 *
 * 4. **记录只追加**。一次 `update` 是一条新记录，当前状态由折叠得出。没有原地改写，
 *    因此"重启后逐条相同"是结构性的，而不是靠谁记得别去改历史。
 *
 * **压缩不影响这里的状态**：压缩遮蔽的是会话历史投影出的**消息**，而工作项状态由本模块
 * 从工作项记录折叠而来，两者根本不是同一条投影（见 `topos-work-tree/proposal.md` 的裁决）。
 */
import type { SessionId } from '@topos/core';
import type { EventStore, StreamId } from '@topos/core';

import { assertNoLegacyAssignee } from './legacy-assignee.js';
import {
  WorkError,
  type WorkApplyResult,
  type WorkId,
  type WorkItem,
  type WorkOperation,
  type WorkScope,
  type WorkStore,
} from './types.js';

/**
 * 工作项记录在流里的判别式。
 *
 * 会话流是**共用**的——会话事件与工作项记录躺在同一条流上，靠这个字段分辨。
 * 与会话事件同用 `type` 字段名，是为了让"这条记录是什么"永远只看一个位置。
 */
export const WORK_RECORD_TYPE = 'work.op';

/**
 * 工作区流的缺省流名。
 *
 * 与 design §2 的布局对齐：store 根取 `<ws>`、流名取 `work`，落盘即
 * `<ws>/work/events-00000.jsonl`。流名由调用方可覆盖（分片前缀、租户隔离一类的部署约束）。
 */
export const DEFAULT_WORK_STREAM_ID: StreamId = 'work';

interface WorkRecordBase {
  readonly type: typeof WORK_RECORD_TYPE;
  /**
   * 这条记录**落在哪条流上**，不是项的作用域。
   *
   * 两者必须分开：一次提升会在会话流里留下一条 `rescope`（记录的 stream 是 `session`，
   * 而操作把项的 scope 改成 `workspace`）。混用一个字段，这条记录就会被自己的串流检查判死。
   */
  readonly stream: WorkScope;
  /** 跨流归并的全序键。由写入方按"已见最大值 + 1"发放。 */
  readonly order: number;
  /** 写入时刻（epoch 毫秒）。只作审计，不参与任何判定。 */
  readonly at: number;
}

/** 一次操作。 */
export interface WorkOpRecord extends WorkRecordBase {
  readonly op: WorkOperation;
}

/**
 * 结转：作用域迁移时写进**迁入流**的状态副本。
 *
 * 它不是一次新建——`from` 指明这一项从哪条流、哪个会话迁过来，历史仍在原处，
 * 这条记录只是让迁入流的读者能拿到同一个标识下的当前状态。
 */
export interface WorkCarryOverRecord extends WorkRecordBase {
  readonly carryOver: WorkItem;
  readonly from: { readonly stream: WorkScope; readonly sessionId: SessionId };
}

export type WorkRecord = WorkOpRecord | WorkCarryOverRecord;

/** 应用一次操作的纯函数（`work/tree.ts` 的形状）。**注入进来，不在本模块实现**。 */
export type ApplyWorkOperation = (
  items: readonly WorkItem[],
  operation: WorkOperation,
) => WorkApplyResult;

/**
 * 会话作用域工作项的流。**它不是会话日志。**
 *
 * 会话日志的载荷类型 `SessionEvent` 是一个**封闭联合**，`SessionLog.records()`
 * 的返回类型据此写死。把工作项记录塞进那条流，那句类型当场变成谎话，而没有任何
 * 东西会报错——读到的对象带着一个联合里根本没有的 `type`。
 *
 * 所以工作项走自己的流：形状、发号、归并逻辑一个字不变，只是落点分开。
 * 代价是丢掉「工作项操作与对话事件天然同序」这一点，而跨流全序本来就由记录自带的
 * `order` 负责，不依赖它们共用一个发号器。
 */
export interface SessionStream {
  readonly sessionId: SessionId;
  readonly streamId: StreamId;
  readonly store: EventStore<unknown>;
}

export interface WorkStoreOptions {
  /** 会话流。传 `SessionLog` 即可——它正好满足 `SessionStream`。 */
  readonly session: SessionStream;
  /** 工作区流所在的 store（根取 `<ws>`）。 */
  readonly workspaceStore: EventStore<unknown>;
  readonly workspaceStream?: StreamId | undefined;
  readonly applyOperation: ApplyWorkOperation;
  /** 共享同一工作区流的多个存储实例必须经过同一个写协调器。 */
  readonly coordinator?: WorkMutationCoordinator | undefined;
  readonly now?: (() => number) | undefined;
}

export interface WorkMutationCoordinator {
  runExclusive<T>(task: () => Promise<T>): Promise<T>;
}

/** 进程内写协调器；组合根按权威工作区流共享它。 */
export function createWorkMutationCoordinator(): WorkMutationCoordinator {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    runExclusive<T>(task: () => Promise<T>): Promise<T> {
      const pending = queue.then(task);
      queue = pending.then(
        () => undefined,
        () => undefined,
      );
      return pending;
    },
  };
}

interface Positioned {
  readonly record: WorkRecord;
  /** 记录在自己那条流里的序号。同 `order` 时用它兜底定序。 */
  readonly seq: number;
}

interface FoldedState {
  /** 折叠出的全部项（**未按可见性过滤**）。 */
  readonly items: readonly WorkItem[];
  /** 在本会话流里留过痕的标识。可见性判定要用它。 */
  readonly sessionTouched: ReadonlySet<WorkId>;
  readonly maxOrder: number;
}

function corrupt(message: string): WorkError {
  // 串流事故有自己的码（`stream-mismatch`）：它与"模型传了个空标题"是两件事，
  // 合成一个码，调用方就只能靠读文案来区分一次笔误和一次数据损坏。
  // **必须报错而不是跳过**——静默跳过会让一次串流事故表现为"工作项莫名其妙少了几条"，
  // 而那是没人能靠读日志发现的。
  return new WorkError('stream-mismatch', message);
}

function isWorkRecord(value: unknown): value is WorkRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { readonly type?: unknown }).type === WORK_RECORD_TYPE
  );
}

function assertShape(record: WorkRecord, stream: StreamId, seq: number): void {
  const hasPayload = 'op' in record || 'carryOver' in record;
  const scoped = record.stream === 'session' || record.stream === 'workspace';
  if (!hasPayload || !scoped || typeof record.order !== 'number') {
    throw corrupt(`流 ${stream} 第 ${seq} 条工作项记录结构不完整。`);
  }
}

function recordId(record: WorkRecord): WorkId {
  if ('carryOver' in record) {
    return record.carryOver.id;
  }
  return record.op.kind === 'create' ? record.op.item.id : record.op.id;
}

/**
 * 读一条流上的工作项记录。
 *
 * `sharedWithOthers` 区分两种"这条记录不是工作项记录"：会话流本来就与会话事件共用，
 * 跳过是设计；工作区流是本模块独占的，出现别的东西就是事故。
 */
async function readStream(
  store: EventStore<unknown>,
  stream: StreamId,
  expected: WorkScope,
  sharedWithOthers: boolean,
): Promise<Positioned[]> {
  const out: Positioned[] = [];
  for await (const entry of store.read(stream)) {
    if (!isWorkRecord(entry.value)) {
      if (sharedWithOthers) {
        continue;
      }
      throw corrupt(`工作区流 ${stream} 第 ${entry.seq} 条不是工作项记录。`);
    }
    assertShape(entry.value, stream, entry.seq);
    assertNoLegacyAssignee(entry.value, stream, entry.seq);
    if (entry.value.stream !== expected) {
      throw corrupt(
        `流 ${stream} 第 ${entry.seq} 条记录标着 ${entry.value.stream} 流，与它所在的 ${expected} 流不符——两条流串了。`,
      );
    }
    out.push({ record: entry.value, seq: entry.seq });
  }
  return out;
}

/**
 * 跨流全序：先比 `order`，再比流名，最后比流内序号。
 *
 * 后两级只在两个写者抢同一条流时才用得上（design §8 明说单写者属**部署约束**，
 * 不由存储接口保证）。它们保证的不是"谁对"，而是**任何读者都折出同一棵树**——
 * 顺序取决于记录内容，不取决于读取顺序。
 */
function compare(left: Positioned, right: Positioned): number {
  if (left.record.order !== right.record.order) {
    return left.record.order - right.record.order;
  }
  if (left.record.stream !== right.record.stream) {
    return left.record.stream < right.record.stream ? -1 : 1;
  }
  return left.seq - right.seq;
}

function fold(entries: readonly Positioned[], applyOperation: ApplyWorkOperation): FoldedState {
  let items: readonly WorkItem[] = [];
  const sessionTouched = new Set<WorkId>();
  let maxOrder = 0;

  for (const { record, seq } of entries) {
    maxOrder = Math.max(maxOrder, record.order);
    if ('carryOver' in record) {
      // 标识已在即说明来源流也读得到，这条只是同一项的状态副本，落地即空操作。
      if (!items.some((current) => current.id === record.carryOver.id)) {
        items = [...items, record.carryOver];
      }
    } else {
      const outcome = applyOperation(items, record.op);
      if (!outcome.ok) {
        // 重放不过去说明落盘记录与状态对不上（典型成因：两个写者抢同一条流）。
        // 报错而不是跳过：跳过等于悄悄改写历史，且此后每次读都会得到不同的树。
        throw new WorkError(
          outcome.code,
          `重放 ${record.stream} 流第 ${seq} 条记录被拒（${outcome.code}）：${outcome.message}`,
        );
      }
      items = outcome.items;
    }
    if (record.stream === 'session') {
      sessionTouched.add(recordId(record));
    }
  }
  return { items, sessionTouched, maxOrder };
}

/**
 * 本会话交得出来的项：工作区作用域的一律可见；会话作用域的只有在本会话流里留过痕的才算。
 *
 * 第二条不是多余：一项从工作区降级回会话作用域时，那条 `rescope` 落在工作区流上，
 * 于是**每个**会话都会折出这一项——但它只属于做出降级的那个会话。
 */
function visibleItems(state: FoldedState): readonly WorkItem[] {
  return state.items.filter(
    (item) => item.scope === 'workspace' || state.sessionTouched.has(item.id),
  );
}

function operationId(operation: WorkOperation): WorkId {
  return operation.kind === 'create' ? operation.item.id : operation.id;
}

function requireItem(items: readonly WorkItem[], id: WorkId, when: string): WorkItem {
  const found = items.find((item) => item.id === id);
  if (found === undefined) {
    // 走到这里说明注入的 `applyOperation` 报了成功却没留下这一项。宁可报错，
    // 也不能猜一条流写进去——猜错的那条记录会永久留在错误的流里。
    throw new WorkError('not-found', `${when}：操作声称成功，但结果里没有 ${id}。`);
  }
  return found;
}

interface RouteInput {
  readonly operation: WorkOperation;
  readonly before: readonly WorkItem[];
  readonly after: readonly WorkItem[];
  readonly sessionId: SessionId;
  readonly at: number;
  readonly order: number;
  readonly pending: Record<WorkScope, WorkRecord[]>;
}

/** 把一次操作分派到该去的流上，返回用掉之后的 `order`。 */
function route(input: RouteInput): number {
  const { operation, pending } = input;
  const base = { type: WORK_RECORD_TYPE, at: input.at } as const;

  if (operation.kind === 'create') {
    const home = operation.item.scope;
    pending[home].push({ ...base, stream: home, order: input.order + 1, op: operation });
    return input.order + 1;
  }

  const id = operationId(operation);
  const previous = requireItem(input.before, id, `落 ${operation.kind} 记录`);
  if (operation.kind !== 'rescope') {
    pending[previous.scope].push({
      ...base,
      stream: previous.scope,
      order: input.order + 1,
      op: operation,
    });
    return input.order + 1;
  }

  // 迁移：迁出流记 `rescope`（它的折叠因此知道这一项走了），迁入流记结转。
  const next = requireItem(input.after, id, '落 rescope 记录');
  pending[previous.scope].push({
    ...base,
    stream: previous.scope,
    order: input.order + 1,
    op: operation,
  });
  if (next.scope === previous.scope) {
    return input.order + 1;
  }
  pending[next.scope].push({
    ...base,
    stream: next.scope,
    order: input.order + 2,
    carryOver: next,
    from: { stream: previous.scope, sessionId: input.sessionId },
  });
  return input.order + 2;
}

export function createWorkStore(options: WorkStoreOptions): WorkStore {
  const { session, workspaceStore, applyOperation } = options;
  const workspaceStream = options.workspaceStream ?? DEFAULT_WORK_STREAM_ID;
  const now = options.now ?? (() => Date.now());
  // 缺省仍保护单实例；组合根传入共享协调器后，还保护指向同一流的多实例。
  const coordinator = options.coordinator ?? createWorkMutationCoordinator();

  const readState = async (): Promise<FoldedState> => {
    const [fromSession, fromWorkspace] = await Promise.all([
      readStream(session.store, session.streamId, 'session', true),
      readStream(workspaceStore, workspaceStream, 'workspace', false),
    ]);
    return fold([...fromSession, ...fromWorkspace].sort(compare), applyOperation);
  };

  const applyBatch = async (operations: readonly WorkOperation[]): Promise<WorkApplyResult> => {
    const state = await readState();
    const pending: Record<WorkScope, WorkRecord[]> = { session: [], workspace: [] };
    const changed: WorkId[] = [];
    const entered: WorkId[] = [];
    const cancelledAttempts: WorkItem[] = [];
    // **级联的标识要一路透出去**：接线层据它把被级联收尾的作业进程真的掐掉
    // （`work/cancel-on-cascade.ts`）。丢在这一层的话，级联就只改了状态，
    // 而那条命令还在烧 CPU——正是 P5 §5.2 用变异检验守住的性质在新路径上漏掉。
    const cascaded: WorkId[] = [];
    const at = now();
    let items = state.items;
    let order = state.maxOrder;

    for (const operation of operations) {
      const outcome = applyOperation(items, operation);
      // 被拒的一批**一个字都不落盘**：半批记录会让盘上留下一个谁都没同意过的状态。
      if (!outcome.ok) {
        return outcome;
      }
      order = route({
        operation,
        before: items,
        after: outcome.items,
        sessionId: session.sessionId,
        at,
        order,
        pending,
      });
      items = outcome.items;
      for (const id of outcome.cascaded ?? []) {
        if (!cascaded.includes(id)) {
          cascaded.push(id);
        }
      }
      for (const id of outcome.changed) {
        if (!changed.includes(id)) {
          changed.push(id);
        }
      }
      for (const id of outcome.entered ?? []) {
        if (!entered.includes(id)) {
          entered.push(id);
        }
      }
      for (const attempt of outcome.cancelledAttempts ?? []) {
        if (!cancelledAttempts.some((current) => current.id === attempt.id)) {
          cancelledAttempts.push(attempt);
        }
      }
    }

    // **先工作区流，后会话流**。两条流之间没有原子性，只能挑一个更不坏的中断形态：
    // 结转先落、`rescope` 丢了 → 原会话把结转当空操作，状态退回迁移前，没有毒记录；
    // 反过来 `rescope` 先落、结转丢了 → 此后的更新全部路由到工作区流，而别的会话
    // 那里根本没有这一项，每次 load 都会以 `not-found` 炸开，且再也自愈不了。
    if (pending.workspace.length > 0) {
      await workspaceStore.append(workspaceStream, pending.workspace);
    }
    if (pending.session.length > 0) {
      await session.store.append(session.streamId, pending.session);
    }
    // 重新读盘再交结果：`apply` 的返回值与 `load` 的返回值因此是同一个东西，
    // 而不是"内存里以为写成了什么"。
    let result: Extract<WorkApplyResult, { ok: true }> =
      cascaded.length === 0
        ? { ok: true, items: visibleItems(await readState()), changed }
        : { ok: true, items: visibleItems(await readState()), changed, cascaded };
    if (cancelledAttempts.length > 0) {
      result = { ...result, cancelledAttempts };
    }
    return entered.length === 0 ? result : { ...result, entered };
  };

  return {
    async load(): Promise<readonly WorkItem[]> {
      return visibleItems(await readState());
    },

    async apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
      return coordinator.runExclusive(() => applyBatch(operations));
    },
  };
}
