import type { ToposHost } from './host.js';
import type { RequestAnswer } from './request-hub.js';
import type { AgentEnvelope } from './types.js';

/** 任一通道回答成功后立即广播真实未决名单，不等待整轮运行结束。 */
export function answerRequestWithStatus(
  host: Pick<ToposHost, 'requests' | 'sessions'>,
  sessionId: string,
  id: string,
  payload: RequestAnswer,
  notify: (envelope: AgentEnvelope) => void,
): boolean {
  const answered = host.requests.answer(sessionId, id, payload);
  if (answered) {
    const session = host.sessions.get(sessionId);
    notify({
      type: 'status',
      sessionId,
      phase: session?.phase ?? 'running',
      ...(session === undefined ? {} : { statusRevision: session.statusRevision }),
      pending: host.requests.list(sessionId).map(({ id, request }) => ({ id, request })),
    });
  }
  return answered;
}
