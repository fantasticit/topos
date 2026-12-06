/**
 * **按轮认领的运行记账（U19 增补）。**
 *
 * 插件按轮认领一句（不持有会话）时，这一句就是一轮运行：平台替它发运行生命周期帧——插件不得
 * 冒充 `run.started` / `run.finished`（`agent-events-presentation.ts`）——并在收场时往会话日志写
 * `run.settled`。界面据此把这一轮判成完成、给出耗时并折叠处理记录，历史回放据 `run.settled`
 * 取回耗时；平台不认识是哪个插件、跑的是什么。
 *
 * 用量只有墙钟可信（平台按认领启动到收场计），token 与步数一律记 0；`claimedBy` 标明这一轮不是
 * 主模型跑的，模型用量统计据此跳过。**先落盘、再发结束帧**，与主循环同一条纪律：客户端收到终态
 * 就可能立刻去读日志。
 */
import { openSessionLog, type SessionEvent } from '@topos/core';
import { emptyUsage, type RunStatus } from '@topos/core/protocol';

import type { ToposHost } from './host.js';
import { turnJournalOf } from './plugin-session-presenter.js';
import { beginTurnChanges, type TurnChangesHandle } from './turn-changes/turn-recorder.js';

export interface ClaimTurn {
  readonly runId: string;
  readonly workspaceId: string;
  readonly startedAt: number;
  /**
   * 这一轮的改前快照（U07）。认领者的写入不经平台端口，平台在轮首给工作区拍快照、轮末比对；
   * 调用方须在认领者 `start` 之前等它就绪，否则先落盘的改动会被算进「改前」。
   */
  readonly changes: Promise<TurnChangesHandle | undefined>;
}

/** 认领启动前开这一轮：在插件呈现帧所用的同一本账上发运行开始帧。 */
export function openClaimTurn(
  host: ToposHost,
  sessionId: string,
  workspaceId: string,
  runId: string,
): ClaimTurn {
  host.emitFrame(
    sessionId,
    turnJournalOf(host, sessionId, runId).event({ type: 'run.started', runId, sessionId }),
  );
  const changes = host
    .workspaceOf(workspaceId)
    .then((workspace) => beginTurnChanges(host, { workspace, sessionId, runId, mode: 'snapshot' }))
    .catch(() => undefined);
  return { runId, workspaceId, startedAt: Date.now(), changes };
}

/** 收这一轮：写 `run.settled`，再发运行结束帧。写不进日志也照发终态，不让界面停在运行中。 */
export async function closeClaimTurn(
  host: ToposHost,
  sessionId: string,
  turn: ClaimTurn,
  claimedBy: string,
  status: RunStatus,
): Promise<void> {
  // 改动先落盘再记收场：界面在收到结束帧时去取改动卡。
  await (await turn.changes)?.finish();
  const at = Date.now();
  const usage = { ...emptyUsage(), wallMs: Math.max(0, at - turn.startedAt) };
  const settled: SessionEvent = {
    type: 'run.settled',
    runId: turn.runId,
    status,
    usage,
    steps: 0,
    claimedBy,
    at,
  };
  try {
    const store = (await host.workspaceOf(turn.workspaceId)).events;
    await openSessionLog({ store, sessionId }).append([settled]);
  } finally {
    if (host.sessions.get(sessionId)?.workspaceId === turn.workspaceId) {
      host.emitFrame(
        sessionId,
        turnJournalOf(host, sessionId, turn.runId).event({ type: 'run.finished', status, usage }),
      );
    }
  }
}
