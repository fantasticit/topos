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
 * 公开身份、正文、时间与外部执行目录（取自宿主原样回显的附注）。档位、模型档案与预批准不公开——
 * 尤其最后一个，它是一次无人值守运行的授权。
 *
 * 这是宿主那份同名类型的**手抄副本**：本包不许从宿主包 import（见本包 eslint 的
 * `NO_HOST`，以及 `test/package/layer-boundaries.test.ts` —— 那条检查连注释里出现的
 * 包名都算，因为拼出来的模块名同样是一条边界外的引用）。两边各写一遍是这条边界的
 * 既有代价，`AgentEnvelope` 同一处境。
 */
export interface QueuedItem {
  readonly externalProject?: string;
  readonly id: string;
  readonly text: string;
  /** 交上来的那一刻（epoch 毫秒），由宿主给——两个窗口看同一条会话必须是同一个值。 */
  readonly at: number;
}

/**
 * 从回显的附注里取回执行目录：没有即 `undefined`，形状不对即 `null`（整项不要）。
 *
 * 附注是客户端自己交的数据，宿主原样回显。本客户端只往一个插件（执行这一句的那个）
 * 写 `project` 这一格，所以恰好一格带着字符串 `project` 时就是它；本层不认识插件标识。
 */
function externalProjectOf(annotations: unknown): string | undefined | null {
  if (annotations === undefined) {
    return undefined;
  }
  if (typeof annotations !== 'object' || annotations === null || Array.isArray(annotations)) {
    return null;
  }
  const projects: string[] = [];
  for (const note of Object.values(annotations as Record<string, unknown>)) {
    if (typeof note !== 'object' || note === null || Array.isArray(note)) {
      return null;
    }
    const project = (note as Record<string, unknown>).project;
    if (project !== undefined && typeof project !== 'string') {
      return null;
    }
    if (project !== undefined) {
      projects.push(project);
    }
  }
  return projects.length === 1 ? projects[0] : undefined;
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
    const { id, text, at, annotations } = raw as {
      id?: unknown;
      text?: unknown;
      at?: unknown;
      annotations?: unknown;
    };
    if (typeof id !== 'string' || typeof text !== 'string' || typeof at !== 'number') {
      return undefined;
    }
    const externalProject = externalProjectOf(annotations);
    if (externalProject === null) {
      return undefined;
    }
    items.push({ id, text, at, ...(externalProject === undefined ? {} : { externalProject }) });
  }
  return items;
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
      readonly restoring?: true;
    }
  | undefined {
  const items = queuedItemsFrom(body.items);
  if (typeof body.sessionId !== 'string' || items === undefined) {
    return undefined;
  }
  return {
    type: 'queue',
    sessionId: body.sessionId,
    items,
    ...(body.restoring === true ? { restoring: true as const } : {}),
  };
}
