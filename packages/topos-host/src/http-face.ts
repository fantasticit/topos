/**
 * 控制面的 **HTTP 面**。此前它对一切非 WS 请求硬编码 404。
 *
 * 现在它有两条路，两条都**只认长期令牌**（把关在 `listen.ts`，进到这里的请求
 * 已经过了那道闸）：
 *
 *  - `GET /ticket` —— 换一张一次性握手票据。持有长期令牌的只有壳与开发服，
 *    它们拿票据转交给页面，于是页面上不再驻留长期凭证。
 *  - `GET /plugin-asset/<id>/<path>` —— 已授信插件目录下的静态资源。壳的自定义
 *    协议把页面的请求转到这里，判定全在 Node 这一侧（理由见 `plugin-assets.ts`）。
 *  - `GET /desktop-status` —— 桌面壳后台观察任务状态。它让通知不依赖可能被系统
 *    挂起的 WebView；长期令牌仍只留在壳进程里。
 *
 * **为什么是改传输面，而不是让壳自己读盘**：壳读盘就得在 Rust 里再实现一遍
 * 目录树摘要与软链解析，那是同一条安全边界的第二份实现。改这里的代价是这个
 * 文件加了两条路由；改那边的代价是一份会漂移的判定。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { URL } from 'node:url';

import type { ToposHost } from './host.js';
import { parsePluginAssetPath, readPluginAsset } from './plugin-assets.js';
import { isDerivedSessionId, titledSessions } from './session-logs.js';
import { clientNotificationsEnabled, readDesktopConfig } from './desktop-config.js';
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
    response.writeHead(200, { ...NO_STORE, 'Content-Type': 'application/json; charset=utf-8' });
    response.end(
      JSON.stringify({ sessions, clientNotifications: settings.clientNotifications !== false }),
    );
    return;
  }
  const asset = parsePluginAssetPath(url.pathname);
  if (asset !== undefined) {
    await servePluginAsset(input, asset);
    return;
  }
  response.writeHead(404, NO_STORE);
  response.end();
}

async function servePluginAsset(
  input: HttpFaceRequest,
  asset: { readonly pluginId: string; readonly path: string },
): Promise<void> {
  const { response } = input;
  const result = await readPluginAsset({
    layout: input.host.process.layout,
    resolver: input.host.process.pathResolver,
    pluginId: asset.pluginId,
    path: asset.path,
  }).catch((error: unknown) => {
    /*
     * **算不出摘要、读不动账本一律当拒绝**，不是当"没事发生"。
     *
     * 账本坏了退化成"随便给"正是攻击者想要的中间态；退化成 500 而不留痕则是
     * 排障时的黑洞——插件资源加载不出来，页面上什么都不显示，日志里一个字没有。
     */
    process.stderr.write(
      `[topos-host] 插件资源 ${asset.pluginId}/${asset.path} 判定失败：${String(error)}\n`,
    );
    return {
      ok: false as const,
      status: 403 as const,
      reason: '无法判定该插件的授信状态，其资源不予加载。请在「插件」页重新批准它。',
    };
  });
  if (!result.ok) {
    response.writeHead(result.status, { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(result.reason);
    return;
  }
  response.writeHead(200, { ...NO_STORE, 'Content-Type': result.contentType });
  response.end(result.bytes);
}
