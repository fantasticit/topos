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
import type { EventBus, SerialEventDefinition } from '../registry/events.js';
import { defineEvent } from '../registry/events.js';

import type { SessionEvent, SessionId } from './types.js';

export type SessionErrorCode =
  /** 会话 id 非法（空、超长、含路径分隔符等）。 */
  | 'INVALID_SESSION_ID'
  /** 派生目标会话已有内容——继续写会把两段历史缝在一起。 */
  | 'FORK_TARGET_NOT_EMPTY'
  /** 派生位置超出来源会话的末尾。 */
  | 'FORK_SEQ_OUT_OF_RANGE';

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

/** 与 store 的流 id 同一套字符集：会话 id 也绝不能拼出路径。 */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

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
  append(events: readonly SessionEvent[]): Promise<{ from: number; to: number }>;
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

export function openSessionLog(options: SessionLogOptions): SessionLog {
  assertSessionId(options.sessionId);
  const { store, sessionId, events } = options;
  const streamId = options.streamId ?? streamIdForSession(sessionId);

  const timedBatch = (batch: readonly SessionEvent[]): readonly SessionEvent[] => {
    if (options.stampMissingAt !== true) {
      return batch;
    }
    const now = options.now ?? Date.now;
    return batch.map((event) => (event.at === undefined ? { ...event, at: now() } : event));
  };

  const collect = async (upToSeq: number): Promise<StoredRecord<SessionEvent>[]> => {
    const out: StoredRecord<SessionEvent>[] = [];
    for await (const record of store.read(streamId)) {
      if (record.seq > upToSeq) {
        break;
      }
      out.push(record);
    }
    return out;
  };

  return {
    sessionId,
    streamId,
    store,

    async append(batch: readonly SessionEvent[]) {
      const persisted = timedBatch(batch);
      const range = await store.append(streamId, persisted);
      if (events !== undefined && persisted.length > 0) {
        const records = persisted.map((value, offset) => ({ seq: range.from + offset, value }));
        await events.emit(SESSION_EVENT_APPENDED, { sessionId, streamId, records });
      }
      return range;
    },

    read(fromSeq = 0) {
      return store.read(streamId, fromSeq);
    },

    async records(recordsOptions: RecordsOptions = {}) {
      return collect(recordsOptions.upToSeq ?? Number.POSITIVE_INFINITY);
    },

    async lastSeq() {
      return store.lastSeq(streamId);
    },
  };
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

  const parentLast = await source.lastSeq();
  const atSeq = input.atSeq ?? parentLast;
  if (atSeq < 0 || atSeq > parentLast) {
    throw new SessionError(
      'FORK_SEQ_OUT_OF_RANGE',
      `派生位置 ${atSeq} 超出会话 ${source.sessionId} 的范围（末尾为 ${parentLast}）。`,
    );
  }

  const seed = await source.records({ upToSeq: atSeq });
  await child.append([
    {
      type: 'session.forked',
      parentSessionId: source.sessionId,
      parentSeq: atSeq,
      seedCount: seed.length,
    },
    ...seed.map((record) => record.value),
  ]);
  return child;
}
