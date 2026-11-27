import { randomUUID } from 'node:crypto';
import type { ToposHost } from '../host.js';
import type { PendingRequest } from '../request-hub.js';
import { nativeError } from './window-registry.js';

export interface AttentionEvent {
  eventId: string;
  revision: number;
  kind: 'attention' | 'completed' | 'error';
}
export interface AttentionPresentation {
  foreground: boolean;
  statusVisible: boolean;
  notifications: boolean;
  privacy: boolean;
}
/** 所有提醒出口共享一次声音记录；状态可见由原生呈现回执决定。 */
export class AttentionRouter {
  private readonly heard = new Map<string, number>();
  route(event: AttentionEvent, presentation: AttentionPresentation) {
    let outlet = 'inbox';
    if (presentation.notifications) {
      outlet = 'system';
    }
    if (presentation.statusVisible && !presentation.privacy) {
      outlet = 'status';
    }
    if (presentation.foreground) {
      outlet = 'inline';
    }
    if (event.kind === 'error' && presentation.notifications) {
      outlet = 'system';
    }
    const key = `${event.eventId}:${event.revision}`;
    const now = Date.now();
    for (const [id, at] of this.heard) {
      if (now - at > 86_400_000) {
        this.heard.delete(id);
      }
    }
    const sound = outlet !== 'inline' && outlet !== 'inbox' && !this.heard.has(key);
    if (sound) {
      this.heard.set(key, now);
    }
    while (this.heard.size > 1024) {
      this.heard.delete(this.heard.keys().next().value!);
    }
    return { outlet, sound };
  }
}
interface RequestTicket {
  owner: object;
  workspaceId: string;
  sessionId: string;
  runId: string | undefined;
  pending: PendingRequest;
  expiresAt: number;
}
export class NativeAttention {
  readonly router = new AttentionRouter();
  private readonly tickets = new Map<string, RequestTicket>();
  constructor(private readonly host: ToposHost) {}
  read(owner: object, workspaceId: string, sessionId: string) {
    const session = this.host.sessions.get(sessionId);
    if (session?.workspaceId !== workspaceId) {
      return nativeError('TASK_UNAVAILABLE', '任务已不可用。请从任务列表重新打开。');
    }
    const pending = this.host.requests.list(sessionId);
    for (const [key, ticket] of this.tickets) {
      if (ticket.expiresAt <= Date.now()) {
        this.tickets.delete(key);
      }
    }
    const privacyCovered = covered(this.host);
    return pending.map((entry) => {
      const token = randomUUID();
      const request = entry.request;
      // 仅完整的单次低风险通用权限请求可在浮窗处理，其他请求回原任务。
      const actionable =
        !privacyCovered &&
        pending.length === 1 &&
        request.type === 'permission' &&
        request.command !== undefined &&
        request.command.length <= 16_384 &&
        request.effect === 'read' &&
        request.approvalMode !== 'strict';
      if (actionable) {
        this.tickets.set(token, {
          owner,
          workspaceId,
          sessionId,
          runId: session.run?.runId,
          pending: entry,
          expiresAt: Date.now() + 30_000,
        });
      }
      while (this.tickets.size > 256) {
        this.tickets.delete(this.tickets.keys().next().value!);
      }
      return {
        requestId: entry.id,
        requestRevision: token,
        actionable,
        detail: request.type === 'permission' && !privacyCovered ? (request.command ?? null) : null,
        actions: actionable && !privacyCovered ? ['allowed-once', 'rejected'] : [],
      };
    });
  }
  answer(owner: object, token: string, decision: string) {
    if (decision !== 'allowed-once' && decision !== 'rejected') {
      return nativeError('INVALID_PARAMS', '该请求操作不受支持。请返回原任务处理。');
    }
    const ticket = this.tickets.get(token);
    if (
      ticket === undefined ||
      ticket.owner !== owner ||
      ticket.expiresAt <= Date.now() ||
      covered(this.host)
    ) {
      return nativeError(
        'REQUEST_TICKET_EXPIRED',
        '请求已过期或当前内容不可见。请返回任务重新查看。',
      );
    }
    const session = this.host.sessions.get(ticket.sessionId);
    const pending = this.host.requests.get(ticket.pending.id);
    if (
      session?.workspaceId !== ticket.workspaceId ||
      session.run?.runId !== ticket.runId ||
      pending?.request !== ticket.pending.request
    ) {
      this.tickets.delete(token);
      return { accepted: false };
    }
    this.tickets.delete(token);
    return {
      accepted: this.host.answerRequest(ticket.sessionId, pending.id, {
        type: 'permission',
        decision,
      }),
    };
  }
}
import { handleDesktopPrivacy } from '../desktop-privacy-rpc.js';
function covered(host: ToposHost) {
  const state = handleDesktopPrivacy(host, 'desktop.privacy.read', {});
  return 'phase' in state && state.phase === 'covered';
}
const controllers = new WeakMap<ToposHost, NativeAttention>();
export function nativeAttentionOf(host: ToposHost) {
  let controller = controllers.get(host);
  if (controller === undefined) {
    controller = new NativeAttention(host);
    controllers.set(host, controller);
  }
  return controller;
}

const delivered = new WeakMap<ToposHost, Map<string, number>>();
/** 原生通知的真实入口：状态、用户偏好和正文均由宿主取得，不信任通知传来的标题。 */
export async function claimDesktopNotification(
  host: ToposHost,
  sessionId: string,
  phase: string,
  foreground: boolean,
) {
  const session = host.sessions.get(sessionId);
  if (session === undefined || session.phase !== phase) {
    return { deliver: false };
  }
  const revision = session.statusRevision ?? 0;
  const title = await readTaskTitle(host, { workspaceId: session.workspaceId, sessionId }).catch(
    () => undefined,
  );
  const current = host.sessions.get(sessionId);
  if (current?.phase !== phase || (current.statusRevision ?? 0) !== revision) {
    return { deliver: false };
  }
  const enabled = readDesktopConfig(host.process.home).clientNotifications !== false;
  let kind: AttentionEvent['kind'] = 'completed';
  if (phase === 'error') {
    kind = 'error';
  }
  if (phase === 'needs-input') {
    kind = 'attention';
  }
  const eventId = `${nativeLifecycleOf(host).epoch}:${sessionId}`;
  const result = nativeAttentionOf(host).router.route(
    { eventId, revision, kind },
    {
      foreground,
      statusVisible: false,
      notifications: enabled,
      privacy: covered(host),
    },
  );
  let events = delivered.get(host);
  if (events === undefined) {
    events = new Map();
    delivered.set(host, events);
  }
  const key = `${eventId}:${revision}`;
  const shouldDeliver = result.outlet === 'system' && enabled && !events.has(key);
  if (shouldDeliver) {
    events.set(key, Date.now());
  }
  while (events.size > 1024) {
    events.delete(events.keys().next().value!);
  }
  return {
    ...result,
    deliver: shouldDeliver,
    body: covered(host)
      ? '应用中有新的任务状态，请返回应用查看。'
      : (title ?? '请返回应用查看任务状态。'),
  };
}
import { readDesktopConfig } from '../desktop-config.js';
import { nativeLifecycleOf } from './lifecycle.js';

import { readTaskTitle } from '../task-title.js';
