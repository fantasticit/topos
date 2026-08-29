/**
 * **这条会话还排着哪些没执行的话**，以及它在直播状态里的位置。
 *
 * ## 为什么是 `LiveState` 上单独一张表，而不是挂进 `UiSession`
 *
 * `hydrate` 会用 `asSessions` 的白名单**整条重建** `sessions` 数组——今天只有
 * `preview` 靠 `keepSessionTitles` 单独救回来。而 `archiveSession` 那条路 hydrate
 * 之后**不 attach**，于是挂在会话上的队列会当场消失，且没有任何一条路补得回来，
 * 直到下一次队列真的变了才重新出现。挂在这里就与那次整份替换无关。
 *
 * 顺带也躲开了 `live-state.ts` 的有效行上限：状态形状与解析都在这一份里。
 *
 * ## 全量快照，不是增量
 *
 * 队列同时有三个改动方：用户（改序/撤/改文本/插队）、泵（认领出队）、放行失败时的
 * 回填。增量要求三方对同一个序号达成一致，而它们隔着 `await`；全量则天然幂等，
 * 重复发一遍不会错。所以每一条 `queue` 信封都**整体替换**该会话那一份。
 */

/**
 * 队列里的一项。
 *
 * **只有这三格**：档位、模型档案与预批准是执行参数，界面既不摆也不该拿到——
 * 尤其最后一个，它是一次无人值守运行的授权。
 *
 * 这是宿主那份同名类型的**手抄副本**：本包不许从宿主包 import（见本包 eslint 的
 * `NO_HOST`，以及 `test/package/layer-boundaries.test.ts` —— 那条检查连注释里出现的
 * 包名都算，因为拼出来的模块名同样是一条边界外的引用）。两边各写一遍是这条边界的
 * 既有代价，`AgentEnvelope` 同一处境。
 */
export interface QueuedItem {
  readonly id: string;
  readonly text: string;
  /** 交上来的那一刻（epoch 毫秒），由宿主给——两个窗口看同一条会话必须是同一个值。 */
  readonly at: number;
}

/** 按会话存的队列快照。 */
export type QueueSnapshots = Readonly<Record<string, readonly QueuedItem[]>>;

/**
 * 这条会话此刻排着什么。**没听说过的会话就是空表**，不是 `undefined`——调用点是
 * 渲染，返回 `undefined` 只会把判空推到每一个用它的地方。
 */
export function queuedItemsOf(
  state: { readonly queues: QueueSnapshots },
  sessionId: string,
): readonly QueuedItem[] {
  return state.queues[sessionId] ?? [];
}

/** 整体替换这条会话那一份。 */
export function withQueueSnapshot(
  queues: QueueSnapshots,
  sessionId: string,
  items: readonly QueuedItem[],
): QueueSnapshots {
  return { ...queues, [sessionId]: items };
}

/**
 * 把线上那份 `items` 逐字段重建出来，**有一笔不对就整条不要**。
 *
 * 逐字段而不是原样赋值，与 `parseClientEnvelope` 其余各档同一条规矩：漏一笔的形态
 * 是两头各有用例、中间整个丢掉，而全仓一条用例都不会红。半截落地更糟——界面会画出
 * 一个没有时刻、或者没有身份（于是撤不掉、改不了）的幽灵项。
 */
export function queuedItemsFrom(value: unknown): readonly QueuedItem[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items: QueuedItem[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) {
      return undefined;
    }
    const { id, text, at } = raw as { id?: unknown; text?: unknown; at?: unknown };
    if (typeof id !== 'string' || typeof text !== 'string' || typeof at !== 'number') {
      return undefined;
    }
    items.push({ id, text, at });
  }
  return items;
}

/**
 * 把一条 `queue` 信封落进直播状态。**整体替换**这条会话那一份。
 *
 * 泛型而不是直接收 `LiveState`：那会让 `live-state.ts` 与本文件互相 import。
 * 它只需要认识 `queues` 这一格。
 */
export function applyQueueEnvelope<S extends { readonly queues: QueueSnapshots }>(
  state: S,
  sessionId: string,
  items: readonly QueuedItem[],
): S {
  return { ...state, queues: withQueueSnapshot(state.queues, sessionId, items) };
}

/**
 * 线上那条 `queue` 信封的白名单重建。形状不对就 `undefined`，由调用方整条丢弃。
 *
 * 返回结构化字面量而不是 `AgentEnvelope`：同样为了不与 `live-state.ts` 形成环。
 */
export function queueEnvelopeOf(body: Record<string, unknown>):
  | {
      readonly type: 'queue';
      readonly sessionId: string;
      readonly items: readonly QueuedItem[];
    }
  | undefined {
  const items = queuedItemsFrom(body.items);
  if (typeof body.sessionId !== 'string' || items === undefined) {
    return undefined;
  }
  return { type: 'queue', sessionId: body.sessionId, items };
}
