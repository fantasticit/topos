import type { ToposHost } from '../host.js';

export interface AttentionEvent {
  eventId: string;
  revision: number;
  kind: 'attention' | 'completed' | 'error';
}
export interface AttentionPresentation {
  foreground: boolean;
  notifications: boolean;
}
/** 所有提醒出口共享一次声音记录。 */
export class AttentionRouter {
  private readonly heard = new Map<string, number>();
  route(event: AttentionEvent, presentation: AttentionPresentation) {
    // 不在前台且没开通知：不投递、不响，任务状态留在列表里。
    let outlet = 'none';
    if (presentation.notifications) {
      outlet = 'system';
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
    const sound = outlet === 'system' && !this.heard.has(key);
    if (sound) {
      this.heard.set(key, now);
    }
    while (this.heard.size > 1024) {
      this.heard.delete(this.heard.keys().next().value!);
    }
    return { outlet, sound };
  }
}
export class NativeAttention {
  readonly router = new AttentionRouter();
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
    controller = new NativeAttention();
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
    { foreground, notifications: enabled },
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
