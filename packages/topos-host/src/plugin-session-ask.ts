/**
 * **认领中的会话上向用户提问。** 会话控制端口的 `ask` 与会话工具访问的提问通道共用。
 *
 * 停一张提问卡要做的事与主运行的提问通道一样：停槽、发请求帧、把会话置为等输入；另把槽记进
 * 认领的 `asks`，收场与收回认领时按取消兑现。
 *
 * 会话工具访问的通道在此之上再补三件：挂到认领的出卡队尾，与审批卡、越界申请一张一张出；
 * 认发起方的信号，中止时撤卡（写法同主运行的 `askResponderOf`）；轮到时认领已收回、换绑或插件
 * 这一代不在运行，判不可用、不出卡。
 */
import { randomUUID } from 'node:crypto';

import type { InputRequest, InputResponder } from '@topos/core';

import type { ToposHost } from './host.js';
import type { PermissionClaim } from './plugin-session-permission.js';
import { turnJournalOf } from './plugin-session-presenter.js';

type InputAnswer = Awaited<ReturnType<InputResponder>>;
type Journal = ReturnType<ToposHost['journalOf']>;

/**
 * 认领上停卡用的日志本。
 *
 * 客户端按帧头的运行标识把行归位。按轮认领时卡片必须记在这一轮上，与认领者的呈现帧同一
 * 运行标识；另开一本的话，界面把卡片当成另一轮，排到这一轮的回复之后、单独成段。整会话
 * 持有没有轮次，用调用方给的那本。
 */
export function claimCardJournal(
  host: ToposHost,
  sessionId: string,
  claim: PermissionClaim,
  fallback: () => Journal,
): Journal {
  return claim.turn === undefined ? fallback() : turnJournalOf(host, sessionId, claim.turn.runId);
}

/**
 * 停一张提问卡，等到作答或被兑现；带信号时中止即撤卡。
 *
 * `fallbackJournal` 只在认领没有轮次时用；按轮认领时卡片记在这一轮上（`claimCardJournal`）。
 */
export async function parkClaimInput(
  host: ToposHost,
  sessionId: string,
  claim: PermissionClaim,
  fallbackJournal: Journal,
  request: InputRequest,
  signal?: AbortSignal,
): Promise<InputAnswer> {
  const id = randomUUID();
  claim.asks.add(id);
  const answer = host.requests.parkInput(sessionId, id, request);
  host.emitFrame(
    sessionId,
    claimCardJournal(host, sessionId, claim, () => fallbackJournal).request(id, request),
  );
  host.emitStatus(sessionId, 'needs-input');
  const withdraw = (): void => {
    host.answerRequest(sessionId, id, { type: 'input', outcome: 'cancelled' });
  };
  signal?.addEventListener('abort', withdraw, { once: true });
  try {
    return await answer;
  } finally {
    claim.asks.delete(id);
    signal?.removeEventListener('abort', withdraw);
  }
}

/**
 * 会话工具访问交给工具的提问通道。`usable` 是这份认领此刻是否仍可用（归属与插件这一代）。
 */
export function claimInputResponder(
  host: ToposHost,
  sessionId: string,
  claim: PermissionClaim,
  journal: Journal,
  usable: () => boolean,
): InputResponder {
  return (request, context) => {
    const turn = claim.permissionTail.then((): Promise<InputAnswer> | InputAnswer => {
      if (context.signal?.aborted === true) {
        return { outcome: 'cancelled' };
      }
      if (!usable()) {
        return { outcome: 'unavailable' };
      }
      return parkClaimInput(host, sessionId, claim, journal, request, context.signal);
    });
    claim.permissionTail = turn.catch(() => undefined);
    return turn;
  };
}
