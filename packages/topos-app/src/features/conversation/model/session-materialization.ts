import {
  MATERIALIZATION_PENDING_NOTICE_CODE,
  MATERIALIZATION_RECOVERED_NOTICE_CODE,
  REPLAY_NOTICE_CODES,
  type ServerFrame,
} from '@topos/core/protocol';

/** App 会话层对展示物化状态的唯一折叠规则。 */
export function applySessionMaterializationFrame(
  current: ReadonlySet<string>,
  sessionId: string,
  frame: ServerFrame,
): ReadonlySet<string> {
  if (frame.kind !== 'event' || frame.event.type !== 'notice') {
    return current;
  }
  if (
    frame.event.code === MATERIALIZATION_PENDING_NOTICE_CODE ||
    frame.event.code === REPLAY_NOTICE_CODES.materializationPending
  ) {
    return new Set([...current, sessionId]);
  }
  if (frame.event.code !== MATERIALIZATION_RECOVERED_NOTICE_CODE || !current.has(sessionId)) {
    return current;
  }
  const next = new Set(current);
  next.delete(sessionId);
  return next;
}

export function sessionMaterializationPending(
  sessions: ReadonlySet<string>,
  sessionId: string | null,
): boolean {
  return sessionId !== null && sessions.has(sessionId);
}
