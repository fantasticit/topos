import type { ExportedSession } from './sessions.js';

/**
 * 把包里散落在各条会话事件流中的**失败工具调用**摊成一张表。
 *
 * ## 为什么是"摊平"而不是"收集"
 *
 * 这些事实**本来就在包里**：每条会话的 `records` 是原样的事件流，而 `tool.finished`
 * 上带着工具名、结局、耗时与那条错（`protocol/events.ts`）。按「模型可见即已记录」
 * 那条规矩，工具调用从来就没有漏记过。
 *
 * 缺的不是数据，是**取用的代价**：要回答"最近哪些工具在报错"，得先在几千条事件里
 * 自己筛，而这恰恰是排障时最常做的一件事。所以这一层不新开存储、不新开落点，只把
 * 已经在盘上的东西换个索引摆一遍——历史数据因此立刻可用，不必等新的错误产生。
 *
 * ## 只收 `error` 那一档
 *
 * `ToolStatus` 是四档：`ok` / `error` / `rejected` / `cancelled`。后两档**不是错误**：
 * `rejected` 是审批没通过、`cancelled` 是运行被中断，两者都是**有人做了决定**。
 * 混进来的后果很具体——一张本该"逐条去修"的表会被自己拒绝掉的调用淹没，而那些
 * 一个都不用修，于是这张表很快就没人看了。
 *
 * ## 子会话一并摊
 *
 * 子代理与团队成员的会话挂在 `children` 上，它们跑的工具与主会话的一样会失败，
 * 而排障的人不关心那次调用发生在哪一层——漏掉它们，表上就会缺掉最难查的那一批。
 */

/** 摊平后的一条。字段取自 `tool.finished`，一个都不改写。 */
export interface ExportedToolFailure {
  readonly sessionId: string;
  readonly workspaceId: string;
  /** 这条会话由哪个定时任务开出来的。手工开的会话没有这一格。 */
  readonly automationTaskId?: string;
  /** 事件在流里的序号——同一毫秒里的先后只有它说得清。 */
  readonly seq: number;
  /** 事件时刻（epoch 毫秒）。取不到时缺席，不填 0：0 会被读成 1970 年。 */
  readonly at?: number;
  readonly callId: string;
  readonly kind: string;
  readonly name: string;
  readonly status: string;
  readonly durationMs?: number;
  /** 原样的那条错。**不改写也不摘要**：改写过的错误在排障时等于二手消息。 */
  readonly error?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 一条存储记录 → 一条失败调用；不是那一档就给 `undefined`。
 *
 * 解析刻意宽松：这些记录是**盘上早就写好的**，其中可能有老版本写下的形状。为一条
 * 认不出的记录让整份导出失败，与这份包的用途（出事之后拿去看）正好相反。
 */
function failureOf(
  record: unknown,
  session: Pick<ExportedSession, 'sessionId' | 'workspaceId' | 'automationTaskId'>,
): ExportedToolFailure | undefined {
  if (!isRecord(record)) {
    return undefined;
  }
  const value = record.value;
  if (!isRecord(value) || value.type !== 'tool.finished' || value.status !== 'error') {
    return undefined;
  }
  const at = numberOf(record.at) ?? numberOf(value.at);
  const durationMs = numberOf(value.durationMs);
  return {
    sessionId: session.sessionId,
    workspaceId: session.workspaceId,
    ...(session.automationTaskId === undefined
      ? {}
      : { automationTaskId: session.automationTaskId }),
    seq: numberOf(record.seq) ?? 0,
    ...(at === undefined ? {} : { at }),
    callId: stringOf(value.callId),
    kind: stringOf(value.kind),
    name: stringOf(value.name),
    status: 'error',
    ...(durationMs === undefined ? {} : { durationMs }),
    ...(value.error === undefined ? {} : { error: value.error }),
  };
}

/** 一条会话连同它派出去的那些，逐层摊平。 */
function fromSession(session: ExportedSession): ExportedToolFailure[] {
  const own = session.records.flatMap((record) => {
    const one = failureOf(record, session);
    return one === undefined ? [] : [one];
  });
  const children = session.children.flatMap((child) =>
    fromSession({
      sessionId: child.sessionId,
      workspaceId: session.workspaceId,
      ...(session.automationTaskId === undefined
        ? {}
        : { automationTaskId: session.automationTaskId }),
      records: child.records,
      // 子会话的 `children` 是可选的（`ChildSessionLog`）——它自己也可能派出去过。
      children: child.children ?? [],
    }),
  );
  return [...own, ...children];
}

/**
 * 包里全部失败的工具调用，**按时间升序**。
 *
 * 排序取 `at`，缺时刻的排在最后而不是当成 0：当成 0 会把它们顶到 1970 年那一头，
 * 看表的人第一眼读到的就是一批假的"最早发生"。同一时刻内按序号，那是流里的真实先后。
 */
export function toolFailuresOf(
  sessions: readonly ExportedSession[],
): readonly ExportedToolFailure[] {
  return sessions
    .flatMap((session) => fromSession(session))
    .sort((left, right) => {
      if (left.at !== right.at) {
        return (left.at ?? Number.POSITIVE_INFINITY) - (right.at ?? Number.POSITIVE_INFINITY);
      }
      return left.seq - right.seq;
    });
}
