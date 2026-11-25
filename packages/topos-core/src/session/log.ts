/**
 * 会话日志：只追加的事实流，会话层唯一的真相来源（design §7）。
 *
 * **与 `EventStore` 的衔接**：store 用 `StreamId`（不透明键）而不是 `SessionId`，
 * 因为存储不该认识"会话"这个概念——一旦认识，会话类型就要被 store import，
 * 而会话日志又要用 store 落盘，必成环。两者的关系由**会话层**建立：
 * `streamIdForSession()` 是缺省映射（同名），需要分片前缀、租户隔离之类的部署约束时，
 * 由调用方显式传 `streamId` 覆盖。
 *
 * 本模块只做三件事：追加、按序号读、派生。**没有更新，也没有删除**——
 * 有了它们，"日志能重建当时的历史"这句话就不成立了。
 */
import type { EventStore, StoredRecord, StreamId } from '../store/types.js';
import { StoreError } from '../store/types.js';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  toolPresentationCompletedPendingSeqOf,
} from '../protocol/tool-presentation.js';
import { SESSION_ID_PATTERN } from '../protocol/derived-session.js';
import type { EventBus, SerialEventDefinition } from '../registry/events.js';
import { defineEvent } from '../registry/events.js';

import type { SessionEvent, SessionId } from './types.js';
import { assertToolOutputReceiptBatch } from './tool-output-receipts.js';
import { deriveMessages } from './derive.js';
import { assertViewCommitBatch } from './view-commit.js';
import {
  assertForkPresentationBoundary,
  ForkRebaseError,
  rebaseForkRecords,
} from './fork-rebase.js';
import { inspectPresentationMaterialization } from './presentation-materialization.js';
import { digestOf } from './provenance.js';
import { sealedFactProblemOf } from './sealed-facts.js';
import {
  ProjectionMaterializationError,
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
} from './projection-materialization.js';

export type SessionErrorCode =
  /** 会话 id 非法（空、超长、含路径分隔符等）。 */
  | 'INVALID_SESSION_ID'
  /** 派生目标会话已有内容——继续写会把两段历史缝在一起。 */
  | 'FORK_TARGET_NOT_EMPTY'
  /** 派生位置超出来源会话的末尾。 */
  | 'FORK_SEQ_OUT_OF_RANGE'
  /** 来源前缀含绝对序号引用；通用重基准化落地前禁止复制。 */
  | 'FORK_REBASE_REQUIRED'
  /** 两阶段物化尚未补齐，禁止越过未发布事实继续追加。 */
  | 'PROJECTION_PENDING'
  /** pending、receipt 与 completed 的身份或摘要互相冲突。 */
  | 'PROJECTION_MATERIALIZATION_CONFLICT';

export class SessionError extends Error {
  readonly code: SessionErrorCode;

  constructor(code: SessionErrorCode, message: string) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
  }
}

/**
 * 一次追加落定后派发的会话域事件。
 *
 * **串行，且只在写盘成功之后派发**（design §5：会话域禁止瀑布事件）。
 * 事实已经写进日志，监听器无从拦截——能拦截就意味着允许"日志里有、现实中没有"，
 * 那正是不变量要防的漂移。想拦，拦在事实产生之前。
 */
export interface SessionAppended {
  readonly sessionId: SessionId;
  readonly streamId: StreamId;
  readonly records: readonly StoredRecord<SessionEvent>[];
}

export const SESSION_EVENT_APPENDED: SerialEventDefinition<SessionAppended> =
  defineEvent<SessionAppended>('session', 'event.appended');

/** 与 store 的流 id 同一套字符集：会话 id 也绝不能拼出路径。文法只定义一次（派生会话标识同用它）。 */
const SESSION_ID = SESSION_ID_PATTERN;

/** 缺省映射：会话 id 直接当流 id 用。语义上仍是两个概念，只是取值相同。 */
export function streamIdForSession(sessionId: SessionId): StreamId {
  return sessionId;
}

export interface RecordsOptions {
  /** 只取到该序号为止。 */
  readonly upToSeq?: number;
}

export interface SessionLog {
  readonly sessionId: SessionId;
  readonly streamId: StreamId;
  /** 底层存储。派生与诊断需要它；注意经它写入不会派发会话域事件。 */
  readonly store: EventStore<SessionEvent>;
  /** 追加一批事实，返回它们占用的序号区间。 */
  append(
    events: readonly SessionEvent[],
    options?: { readonly signal?: AbortSignal | undefined },
  ): Promise<{ from: number; to: number }>;
  /** 两阶段物化：首批先落盘但不发布，尾批成功后才把两批连续发布。 */
  appendStaged(
    initial: readonly SessionEvent[],
    completionOf: (range: { from: number; to: number }) => readonly SessionEvent[],
  ): Promise<{ from: number; to: number }>;
  /** 进程恢复时补齐一份已落盘、尚未发布的首批事实。 */
  completeStaged(
    initial: readonly StoredRecord<SessionEvent>[],
    completion: readonly SessionEvent[],
  ): Promise<{ from: number; to: number }>;
  /** 流式读取 `fromSeq` 之后的记录。 */
  read(fromSeq?: number): AsyncIterable<StoredRecord<SessionEvent>>;
  /** 一次性取回记录，供投影使用。 */
  records(options?: RecordsOptions): Promise<readonly StoredRecord<SessionEvent>[]>;
  lastSeq(): Promise<number>;
}

export interface SessionLogOptions {
  readonly store: EventStore<SessionEvent>;
  readonly sessionId: SessionId;
  /** 覆盖缺省的会话 id → 流 id 映射。 */
  readonly streamId?: StreamId;
  /** 接上注册表的事件总线后，每次追加落定都会派发 `session/event.appended`。 */
  readonly events?: EventBus;
  /** 新会话组合根开启：为没有时刻的新增事实补写落盘时刻。只读与历史工具保持关闭。 */
  readonly stampMissingAt?: boolean;
  /** 供组合根测试注入的墙钟。 */
  readonly now?: (() => number) | undefined;
}

function assertSessionId(sessionId: SessionId): void {
  if (!SESSION_ID.test(sessionId)) {
    throw new SessionError(
      'INVALID_SESSION_ID',
      `会话 id 非法：${JSON.stringify(sessionId)}；只允许字母数字与 . _ -，且不得含路径分隔符`,
    );
  }
}

function sameCanonicalBatch(
  records: readonly StoredRecord<SessionEvent>[],
  fromSeq: number,
  toSeq: number,
  expected: readonly SessionEvent[],
): boolean {
  const actual = records.filter((record) => record.seq >= fromSeq && record.seq <= toSeq);
  return (
    actual.length === expected.length &&
    actual.every(
      (record, offset) =>
        canonicalSessionEventDigest(record.value) ===
        canonicalSessionEventDigest(expected[offset]!),
    )
  );
}

function completionEndSeq(
  records: readonly StoredRecord<SessionEvent>[],
  pendingSeq: number,
): number | undefined {
  return records.find(
    (record) =>
      record.value.type === 'extension' &&
      record.value.extType === TOOL_PRESENTATION_COMPLETED_TYPE &&
      toolPresentationCompletedPendingSeqOf(record.value.payload) === pendingSeq,
  )?.seq;
}

function canonicalCompletionRange(
  records: readonly StoredRecord<SessionEvent>[],
  pendingSeq: number,
  expected: readonly SessionEvent[],
): { from: number; to: number } | undefined {
  const to = completionEndSeq(records, pendingSeq);
  return to !== undefined && sameCanonicalBatch(records, pendingSeq + 1, to, expected)
    ? { from: pendingSeq + 1, to }
    : undefined;
}

class DefaultSessionLog implements SessionLog {
  readonly sessionId: SessionId;
  readonly streamId: StreamId;
  readonly store: EventStore<SessionEvent>;

  constructor(private readonly options: SessionLogOptions) {
    this.sessionId = options.sessionId;
    this.streamId = options.streamId ?? streamIdForSession(options.sessionId);
    this.store = options.store;
  }

  private assertPublishable(records: readonly StoredRecord<SessionEvent>[]): void {
    this.assertProjectionReceipts(records);
    const state = inspectPresentationMaterialization(records);
    if (state.conflicts.length > 0) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        `会话投影物化记录互相冲突：${state.conflicts.join('、')}。`,
      );
    }
    if (state.unresolved.length > 0) {
      throw new SessionError(
        'PROJECTION_PENDING',
        '会话仍有尚未完成的投影物化，不能继续追加事实。',
      );
    }
  }

  private assertProjectionReceipts(records: readonly StoredRecord<SessionEvent>[]): void {
    try {
      inspectProjectionMaterialization(records);
    } catch (error) {
      if (!(error instanceof ProjectionMaterializationError)) {
        throw error;
      }
      throw new SessionError(error.code, error.message);
    }
  }

  private cas(): NonNullable<EventStore<SessionEvent>['appendIfTail']> {
    if (this.store.appendIfTail === undefined) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        '当前事件存储不支持原子流尾条件追加，拒绝写入会话日志。',
      );
    }
    return this.store.appendIfTail.bind(this.store);
  }

  private publicationLease(): NonNullable<EventStore<SessionEvent>['withStreamPublicationLease']> {
    if (this.store.withStreamPublicationLease === undefined) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        '当前事件存储不支持流级发布租约，拒绝写入会话日志。',
      );
    }
    return this.store.withStreamPublicationLease.bind(this.store);
  }

  private withPublicationLease<T>(task: () => Promise<T>): Promise<T> {
    this.cas();
    return this.publicationLease()(this.streamId, task);
  }

  private timedBatch(batch: readonly SessionEvent[]): readonly SessionEvent[] {
    if (this.options.stampMissingAt !== true) {
      return batch;
    }
    const now = this.options.now ?? Date.now;
    return batch.map((event) => (event.at === undefined ? { ...event, at: now() } : event));
  }

  private async collect(upToSeq: number): Promise<StoredRecord<SessionEvent>[]> {
    const out: StoredRecord<SessionEvent>[] = [];
    for await (const record of this.store.read(this.streamId)) {
      if (record.seq > upToSeq) {
        break;
      }
      out.push(record);
    }
    return out;
  }

  private async publish(records: readonly StoredRecord<SessionEvent>[]): Promise<void> {
    if (this.options.events !== undefined && records.length > 0) {
      await this.options.events.emit(SESSION_EVENT_APPENDED, {
        sessionId: this.sessionId,
        streamId: this.streamId,
        records,
      });
    }
  }

  private async appendCompletion(
    initial: readonly StoredRecord<SessionEvent>[],
    persisted: readonly SessionEvent[],
    expectedTail: number,
  ): Promise<{ from: number; to: number }> {
    if (persisted.some((event) => event.type === 'session.tool-output-receipts')) {
      assertToolOutputReceiptBatch(this.sessionId, await this.collect(expectedTail), persisted);
    }
    if (persisted.some((event) => event.type === 'session.view-commit')) {
      assertViewCommitBatch(
        this.sessionId,
        await this.collect(expectedTail),
        persisted,
        (records, audience) =>
          deriveMessages(this.sessionId, records, audience === undefined ? {} : { audience }),
      );
    }
    const range = await this.cas()(this.streamId, expectedTail, persisted);
    const records = persisted.map((value, offset) => ({ seq: range.from + offset, value }));
    await this.publish([...initial, ...records]);
    return range;
  }

  private async appendAtomically(
    persisted: readonly SessionEvent[],
    signal?: AbortSignal,
  ): Promise<{ from: number; to: number }> {
    const appendIfTail = this.cas();
    for (;;) {
      const before = await this.collect(Number.POSITIVE_INFINITY);
      this.assertPublishable(before);
      const tail = before.at(-1)?.seq ?? 0;
      assertToolOutputReceiptBatch(this.sessionId, before, persisted);
      assertViewCommitBatch(this.sessionId, before, persisted, (records, audience) =>
        deriveMessages(this.sessionId, records, audience === undefined ? {} : { audience }),
      );
      try {
        signal?.throwIfAborted();
        return await appendIfTail(this.streamId, tail, persisted);
      } catch (error) {
        if (!(error instanceof StoreError) || error.code !== 'WRITE_CONFLICT') {
          throw error;
        }
      }
    }
  }

  /** 封存事实（作证、计量）不合规即整批拒写（`sealed-facts.ts`）。 */
  private assertSealedFacts(batch: readonly SessionEvent[]): void {
    for (const event of batch) {
      const problem = sealedFactProblemOf(event, this.sessionId);
      if (problem !== undefined) {
        throw new SessionError('PROJECTION_MATERIALIZATION_CONFLICT', problem);
      }
    }
  }

  async append(
    batch: readonly SessionEvent[],
    appendOptions: { readonly signal?: AbortSignal | undefined } = {},
  ): Promise<{ from: number; to: number }> {
    this.assertSealedFacts(batch);
    const persisted = this.timedBatch(batch);
    return this.withPublicationLease(async () => {
      const range = await this.appendAtomically(persisted, appendOptions.signal);
      await this.publish(persisted.map((value, offset) => ({ seq: range.from + offset, value })));
      return range;
    });
  }

  async appendStaged(
    initial: readonly SessionEvent[],
    completionOf: (range: { from: number; to: number }) => readonly SessionEvent[],
  ): Promise<{ from: number; to: number }> {
    this.assertSealedFacts(initial);
    const persisted = this.timedBatch(initial);
    return this.withPublicationLease(async () => {
      const initialRange = await this.appendAtomically(persisted);
      const records = persisted.map((value, offset) => ({
        seq: initialRange.from + offset,
        value,
      }));
      const completion = completionOf(initialRange);
      if (completion.length === 0) {
        await this.publish(records);
        return initialRange;
      }
      const persistedCompletion = this.timedBatch(completion);
      const allPersisted = await this.collect(Number.POSITIVE_INFINITY);
      const hypothetical = [
        ...allPersisted,
        ...persistedCompletion.map((value, offset) => ({
          seq: initialRange.to + offset + 1,
          value,
        })),
      ];
      this.assertCompleted(hypothetical, '两阶段追加');
      const completed = await this.appendCompletion(records, persistedCompletion, initialRange.to);
      return { from: initialRange.from, to: completed.to };
    });
  }

  private assertCompleted(records: readonly StoredRecord<SessionEvent>[], label: string): void {
    this.assertProjectionReceipts(records);
    const verified = inspectPresentationMaterialization(records);
    if (verified.conflicts.length > 0 || verified.unresolved.length > 0) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        `${label}没有提供与 pending 完整一致的 receipt 集合。`,
      );
    }
  }

  async completeStaged(
    initial: readonly StoredRecord<SessionEvent>[],
    completion: readonly SessionEvent[],
  ): Promise<{ from: number; to: number }> {
    return this.withPublicationLease(() => this.completeStagedWithinLease(initial, completion));
  }

  private async completeStagedWithinLease(
    initial: readonly StoredRecord<SessionEvent>[],
    completion: readonly SessionEvent[],
  ): Promise<{ from: number; to: number }> {
    const persisted = await this.collect(Number.POSITIVE_INFINITY);
    const state = inspectPresentationMaterialization(persisted);
    if (state.conflicts.length > 0) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        `会话投影物化记录互相冲突：${state.conflicts.join('、')}。`,
      );
    }
    const pendingSeq = initial[1]?.seq;
    const initialMatches =
      initial.length === 2 &&
      initial.every(
        (record) => digestOf(record.value) === digestOf(persisted[record.seq - 1]?.value),
      );
    if (pendingSeq === undefined || !initialMatches) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        '恢复批次与日志中的原始事实不一致。',
      );
    }
    if (state.completed.has(pendingSeq)) {
      const completed = canonicalCompletionRange(persisted, pendingSeq, completion);
      if (completed !== undefined) {
        return completed;
      }
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        '已完成的物化批次与本次重试的规范内容或顺序不一致。',
      );
    }
    const pending = state.unresolved[0];
    const tail = persisted.at(-1)?.seq ?? 0;
    const matchesPersisted =
      state.unresolved.length === 1 &&
      pending !== undefined &&
      initial[0]?.seq === pending.source.seq &&
      initial[1]?.seq === pending.record.seq &&
      tail === pending.record.seq;
    if (!matchesPersisted) {
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        '恢复批次不是日志尾部唯一待物化事实，拒绝越过或改写 pending。',
      );
    }
    const persistedCompletion = this.timedBatch(completion);
    const hypothetical = [
      ...persisted,
      ...persistedCompletion.map((value, offset) => ({ seq: tail + offset + 1, value })),
    ];
    this.assertCompleted(hypothetical, '恢复批次');
    try {
      return await this.appendCompletion(initial, persistedCompletion, tail);
    } catch (error) {
      if (!(error instanceof StoreError) || error.code !== 'WRITE_CONFLICT') {
        throw error;
      }
      const concurrent = await this.collect(Number.POSITIVE_INFINITY);
      const refreshed = inspectPresentationMaterialization(concurrent);
      const completed = canonicalCompletionRange(concurrent, pendingSeq, persistedCompletion);
      if (
        refreshed.conflicts.length === 0 &&
        refreshed.completed.has(pendingSeq) &&
        completed !== undefined
      ) {
        return completed;
      }
      throw new SessionError(
        'PROJECTION_MATERIALIZATION_CONFLICT',
        '恢复期间会话流尾已变更，且新尾部不是同一份完成批次。',
      );
    }
  }

  read(fromSeq = 0): AsyncIterable<StoredRecord<SessionEvent>> {
    return this.store.read(this.streamId, fromSeq);
  }

  records(recordsOptions: RecordsOptions = {}): Promise<readonly StoredRecord<SessionEvent>[]> {
    return this.collect(recordsOptions.upToSeq ?? Number.POSITIVE_INFINITY);
  }

  lastSeq(): Promise<number> {
    return this.store.lastSeq(this.streamId);
  }
}

export function openSessionLog(options: SessionLogOptions): SessionLog {
  assertSessionId(options.sessionId);
  return new DefaultSessionLog(options);
}

export interface ForkSessionInput {
  /** 来源会话。 */
  readonly source: SessionLog;
  /** 新会话的 id。 */
  readonly sessionId: SessionId;
  /** 派生位置；缺省为来源会话的末尾。 */
  readonly atSeq?: number;
  /** 子会话落在哪个 store，缺省与来源同store。 */
  readonly store?: EventStore<SessionEvent>;
  readonly streamId?: StreamId;
  readonly events?: EventBus;
}

/** 空目标的序号 1 由 `session.forked` 占用，来源种子从 2 开始。 */
const FIRST_FORK_SEED_SEQ = 2;

/**
 * 从既有会话派生新会话：**把来源事件当种子重新落盘**，而不是留一个指向父日志的指针。
 *
 * 指针方案看着省空间，代价是父会话被压缩、归档或删除时子会话的历史跟着塌掉，
 * 而"日志是唯一真相来源"要求每个会话都能独立重建自己的历史。复制之后，
 * 两个会话各自追加，互不影响。
 */
export async function forkSession(input: ForkSessionInput): Promise<SessionLog> {
  const { source } = input;
  const store = input.store ?? source.store;
  const child = openSessionLog({
    store,
    sessionId: input.sessionId,
    ...(input.streamId === undefined ? {} : { streamId: input.streamId }),
    ...(input.events === undefined ? {} : { events: input.events }),
  });

  if ((await child.lastSeq()) !== 0) {
    throw new SessionError(
      'FORK_TARGET_NOT_EMPTY',
      `会话 ${input.sessionId} 已有内容，不能作为派生目标——那会把两段历史缝在一起。`,
    );
  }

  const parentRecords = await source.records();
  const parentLast = parentRecords.at(-1)?.seq ?? 0;
  const atSeq = input.atSeq ?? parentLast;
  if (atSeq < 0 || atSeq > parentLast) {
    throw new SessionError(
      'FORK_SEQ_OUT_OF_RANGE',
      `派生位置 ${atSeq} 超出会话 ${source.sessionId} 的范围（末尾为 ${parentLast}）。`,
    );
  }

  const seed = parentRecords.filter((record) => record.seq <= atSeq);
  let rebased: readonly SessionEvent[];
  try {
    assertForkPresentationBoundary(parentRecords, atSeq);
    rebased = rebaseForkRecords(seed, FIRST_FORK_SEED_SEQ, {
      parent: source.sessionId,
      child: input.sessionId,
    });
  } catch (error) {
    if (!(error instanceof ForkRebaseError)) {
      throw error;
    }
    throw new SessionError(
      'FORK_REBASE_REQUIRED',
      `来源会话包含无法安全重基准化的序号引用：${error.message}`,
    );
  }
  await child.append([
    {
      type: 'session.forked',
      parentSessionId: source.sessionId,
      parentSeq: atSeq,
      seedCount: seed.length,
    },
    ...rebased,
  ]);
  return child;
}
