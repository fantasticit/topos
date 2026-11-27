/**
 * 控制面的 **HTTP 面**。此前它对一切非 WS 请求硬编码 404。
 *
 * 现在它有两条路，都**只认长期令牌**（把关在 `listen.ts`，进到这里的请求
 * 已经过了那道闸）：
 *
 *  - `GET /ticket` —— 换一张一次性握手票据。持有长期令牌的只有壳与开发服，
 *    它们拿票据转交给页面，于是页面上不再驻留长期凭证。
 *  - `GET /desktop-status` —— 桌面壳后台观察任务状态。它让通知不依赖可能被系统
 *    挂起的 WebView；长期令牌仍只留在壳进程里。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { URL } from 'node:url';

import type { ToposHost } from './host.js';
import { isDerivedSessionId, titledSessions } from './session-logs.js';
import { clientNotificationsEnabled, readDesktopConfig } from './desktop-config.js';
import { taskNotificationsAllowed } from './task-organization.js';
import type { TicketBook } from './ticket.js';

export interface HttpFaceRequest {
  readonly host: ToposHost;
  readonly tickets: TicketBook;
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly url: URL;
}

export interface DesktopSnapshot {
  readonly type: 'snapshot';
  readonly sessions: ReturnType<ToposHost['sessions']['list']>;
  readonly clientNotifications: boolean;
}

/** 同步取快照，供桌面事件通道在注册监听器前建立严格的先后边界。 */
export function desktopSnapshotOf(host: ToposHost): DesktopSnapshot {
  return {
    type: 'snapshot',
    sessions: host.sessions.list().filter((one) => !isDerivedSessionId(one.sessionId)),
    clientNotifications: clientNotificationsEnabled(readDesktopConfig(host.process.home)),
  };
}

/** 这条路上一律不许被缓存：票据是一次性的，资源的授信状态随时会变。 */
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export async function serveHttp(input: HttpFaceRequest): Promise<void> {
  const { request, response, url } = input;
  if (request.method !== 'GET') {
    response.writeHead(405, NO_STORE);
    response.end();
    return;
  }
  if (url.pathname === '/ticket') {
    response.writeHead(200, { ...NO_STORE, 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ ticket: input.tickets.mint() }));
    return;
  }
  if (url.pathname === '/desktop-status') {
    const settings = await input.host.desktopSettings();
    const requested = url.searchParams.get('sessionId');
    const live = input.host.sessions
      .list()
      .filter((one) => !isDerivedSessionId(one.sessionId))
      .filter((one) => requested === null || one.sessionId === requested);
    const workspaceIds = [...new Set(live.map((one) => one.workspaceId))];
    const sessions = (
      await Promise.all(
        workspaceIds.map(async (workspaceId) =>
          titledSessions(
            input.host,
            workspaceId,
            live.filter((one) => one.workspaceId === workspaceId),
          ),
        ),
      )
    ).flat();
    const target = sessions[0];
    const taskAllowed =
      requested === null ||
      (target !== undefined && (await taskNotificationsAllowed(input.host, target)));
    response.writeHead(200, { ...NO_STORE, 'Content-Type': 'application/json; charset=utf-8' });
    response.end(
      JSON.stringify({
        sessions,
        clientNotifications: settings.clientNotifications !== false && taskAllowed,
      }),
    );
    return;
  }
  response.writeHead(404, NO_STORE);
  response.end();
}
