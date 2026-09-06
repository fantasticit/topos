/**
 * 运行台账：**这个客户端见过哪几次运行、各自怎么收的场**。
 *
 * ## 为什么非有不可
 *
 * `run.inspect` 要 `sessionId` + `runId` 两个值，而界面此前哪一个都说不出来——
 * `runId` 一路带到了转录里，但只被拿去拼 React key（`transcript-model.ts` 的
 * `rowIdOf`），没有任何地方留着它。没有这份台账，诊断页上的 inspect 就只剩一个
 * 让用户手打运行标识的输入框。
 *
 * ## 为什么记在帧上而不是问宿主
 *
 * 宿主没有"列出这条会话的所有运行"这个方法，而**帧流里本来就有**：每一帧都带
 * `runId`，`run.finished` 带终态、错误码与谁掐的。多问一次等于第二份真相。
 *
 * 代价要说清楚：**它只记这个客户端在线期间见过的**。重启之后台账是空的，而盘上的
 * 日志仍在——那时 inspect 的入口就没有了。这是一笔明知的欠账，不是可以默认的假设。
 */
import type { RunStatus, ServerFrame } from '@topos/core/protocol';

export interface RunRecord {
  readonly sessionId: string;
  readonly runId: string;
  /**
   * 怎么收的场。**缺席 = 还没收场**——可能正跑着，也可能帧流断在了中途。
   *
   * 与"收场了但失败了"分开：并成一档的话，用户每发一句话诊断页都会多出一条假的失败。
   */
  readonly status?: RunStatus;
  /** `run.finished.error.code`，原样。**是码不是文案**，归因据它分流。 */
  readonly errorCode?: string;
  /** 谁掐的。仅 `status === 'interrupted'` 时有意义。 */
  readonly interruptedBy?: string;
  /**
   * 收场那一刻，取自收场帧的 `ts`（发送端的 Unix 毫秒）。
   *
   * **不读本机的 `Date.now()`**：那记的是"这个客户端什么时候收到的"，重连补发一批
   * 旧帧时，几天前的失败会集体盖上此刻的时刻戳，而屏幕上那一列时间看着毫无破绽。
   *
   * **缺席即那一帧没带时刻**（老服务端）。诊断页据此把时间整个不摆，而不是拿"现在"
   * 顶上——「连着炸三次」与「三天里各炸一次」的处置完全不同。
   */
  readonly finishedAt?: number;
}

/** 会话标识 → 那条会话见过的运行，**按发生顺序**。 */
export type RunLedger = Readonly<Record<string, readonly RunRecord[]>>;

export function emptyLedger(): RunLedger {
  return {};
}

export function runsOf(ledger: RunLedger, sessionId: string): readonly RunRecord[] {
  return ledger[sessionId] ?? [];
}

function runIdOf(frame: ServerFrame): string | undefined {
  const id = (frame as { runId?: unknown }).runId;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/** `run.finished` 的收场事实。别的帧一律回空补丁——它们只证明"这次运行存在过"。 */
function settlementOf(frame: ServerFrame): Partial<RunRecord> {
  if (frame.kind !== 'event') {
    return {};
  }
  const event = (frame as { event?: unknown }).event;
  const body =
    typeof event === 'object' && event !== null ? (event as Record<string, unknown>) : {};
  if (body.type !== 'run.finished' || typeof body.status !== 'string') {
    return {};
  }
  const error = typeof body.error === 'object' && body.error !== null ? body.error : {};
  const code = (error as { code?: unknown }).code;
  const by = body.interruptedBy;
  const at = (frame as { ts?: unknown }).ts;
  return {
    status: body.status as RunStatus,
    ...(typeof code === 'string' ? { errorCode: code } : {}),
    ...(typeof by === 'string' ? { interruptedBy: by } : {}),
    // 帧头上的 `ts` 是必填的，但老服务端真会漏；漏了就不记，别编一个。
    ...(typeof at === 'number' && Number.isFinite(at) ? { finishedAt: at } : {}),
  };
}

/**
 * 把一帧记进台账。
 *
 * **不带 `runId` 的帧一条都不记**（老服务端）：编一个标识出来的话，`run.inspect`
 * 拿着它去问宿主必然扑空，而屏幕上那一条看起来和真的一模一样。
 */
export function appendRun(ledger: RunLedger, sessionId: string, frame: ServerFrame): RunLedger {
  const runId = runIdOf(frame);
  if (runId === undefined) {
    return ledger;
  }
  const current = runsOf(ledger, sessionId);
  const settlement = settlementOf(frame);
  const known = current.some((run) => run.runId === runId);
  if (known && Object.keys(settlement).length === 0) {
    // 同一次运行的第 N 帧，且没带收场事实：什么都没变，别造一个新对象让整树重渲。
    return ledger;
  }
  const next = known
    ? current.map((run) => (run.runId === runId ? { ...run, ...settlement } : run))
    : [...current, { sessionId, runId, ...settlement }];
  return { ...ledger, [sessionId]: next };
}

/**
 * 没能好好收场的那些，**最近的排在最前**。
 *
 * `ok` 不算失败；**还没收场的也不算**——它可能正跑着。中止那一档**照收**：
 * 用户看到的同样是"整轮停了"，而归因说得出是谁掐的（`attributeRunFailure` 那边
 * `interrupted` 有自己的一条根因）。
 */
export function failedRunsOf(ledger: RunLedger): readonly RunRecord[] {
  return Object.values(ledger)
    .flat()
    .filter((run) => run.status !== undefined && run.status !== 'ok')
    .reverse();
}
