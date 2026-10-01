import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { URL } from 'node:url';

import { pluginPackageDigest } from '@topos/plugin-runtime';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

const PREFIX = '/plugin-surface/';
const SESSION_TTL_MS = 5 * 60 * 1_000;
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
});

interface SurfaceSession {
  readonly token: string;
  readonly nonce: string;
  readonly pluginId: string;
  readonly surfaceId: string;
  readonly packageRoot: string;
  readonly digest: string;
  readonly entry: string;
  readonly lifecycle: 'runtime' | 'management';
  readonly expiresAt: number;
}

interface HttpRequestLike {
  readonly method?: string | null | undefined;
}

interface HttpResponseLike {
  writeHead(status: number, headers?: Record<string, string>): unknown;
  end(body?: Uint8Array | string): unknown;
}

const sessions = new WeakMap<ToposHost, Map<string, SurfaceSession>>();

function sessionsOf(host: ToposHost): Map<string, SurfaceSession> {
  const existing = sessions.get(host);
  if (existing !== undefined) {
    return existing;
  }
  const created = new Map<string, SurfaceSession>();
  sessions.set(host, created);
  return created;
}

function available(state: string, lifecycle: 'runtime' | 'management'): boolean {
  return lifecycle === 'management' || state === 'active' || state === 'degraded';
}

export function openPluginSurface(
  host: ToposHost,
  pluginId: string,
  surfaceId: string,
): Readonly<{ path: string; nonce: string; sessionToken: string; generation: number }> {
  const plugin = pluginCatalogOf(host).find((entry) => entry.manifest.id === pluginId);
  const surface = plugin?.manifest.declares.surfaces.find((entry) => entry.id === surfaceId);
  if (
    plugin === undefined ||
    surface === undefined ||
    !available(plugin.state, surface.lifecycle)
  ) {
    throw new HostError(
      'PLUGIN_SURFACE_UNAVAILABLE',
      '此插件界面当前不可用。请检查插件状态或返回插件页重新启用。',
    );
  }
  const token = randomBytes(24).toString('base64url');
  const session: SurfaceSession = Object.freeze({
    token,
    nonce: randomBytes(24).toString('base64url'),
    pluginId,
    surfaceId,
    packageRoot: plugin.packageRoot,
    digest: plugin.digest,
    entry: surface.entry,
    lifecycle: surface.lifecycle,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  sessionsOf(host).set(token, session);
  const query = new URLSearchParams({
    nonce: session.nonce,
    generation: '1',
  });
  return Object.freeze({
    path: `${PREFIX}${token}/${surface.entry}?${query.toString()}`,
    nonce: session.nonce,
    sessionToken: token,
    generation: 1,
  });
}

function liveSession(host: ToposHost, token: string): SurfaceSession | null {
  const session = sessionsOf(host).get(token);
  if (session === undefined || session.expiresAt <= Date.now()) {
    sessionsOf(host).delete(token);
    return null;
  }
  return session;
}

/** 把 surface 发来的 control 调用锁回签发时的插件身份与 runtime 生命周期。 */
export function assertPluginSurfaceControlSession(
  host: ToposHost,
  token: string,
  pluginId: string,
): void {
  const session = liveSession(host, token);
  if (session === null || session.pluginId !== pluginId || session.lifecycle !== 'runtime') {
    throw new HostError(
      'PLUGIN_SURFACE_CONTROL_FORBIDDEN',
      '此插件界面无权执行该操作。请关闭界面后重新打开。',
    );
  }
}

function sessionRequestOf(
  host: ToposHost,
  pathname: string,
): {
  readonly session: SurfaceSession;
  readonly relativePath: string;
} | null {
  if (!pathname.startsWith(PREFIX)) {
    return null;
  }
  const remainder = pathname.slice(PREFIX.length);
  const slash = remainder.indexOf('/');
  if (slash <= 0) {
    return null;
  }
  const token = remainder.slice(0, slash);
  const session = liveSession(host, token);
  if (session === null) {
    return null;
  }
  let relativePath: string;
  try {
    relativePath = decodeURIComponent(remainder.slice(slash + 1));
  } catch {
    return null;
  }
  return { session, relativePath };
}

function headers(contentType: string): Record<string, string> {
  return {
    'Cache-Control': 'no-store',
    'Content-Type': contentType,
    'Content-Security-Policy': CSP,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}

async function safeResource(session: SurfaceSession, relativePath: string): Promise<Buffer | null> {
  const contentType = CONTENT_TYPES[path.extname(relativePath).toLowerCase()];
  if (
    contentType === undefined ||
    (await pluginPackageDigest(session.packageRoot)) !== session.digest
  ) {
    return null;
  }
  const [root, target] = await Promise.all([
    realpath(session.packageRoot),
    realpath(path.resolve(session.packageRoot, relativePath)),
  ]).catch(() => [] as string[]);
  if (root === undefined || target === undefined) {
    return null;
  }
  const relative = path.relative(root, target);
  if (relative === '' || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    return null;
  }
  return readFile(target);
}

/** 在长期令牌鉴权之前处理，因为 URL 自带短期、单 surface 会话能力。 */
export async function servePluginSurface(
  host: ToposHost,
  request: HttpRequestLike,
  response: HttpResponseLike,
  url: URL,
): Promise<boolean> {
  const parsed = sessionRequestOf(host, url.pathname);
  if (!url.pathname.startsWith(PREFIX)) {
    return false;
  }
  if (request.method !== 'GET' || parsed === null) {
    response.writeHead(request.method === 'GET' ? 404 : 405, { 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  const bytes = await safeResource(parsed.session, parsed.relativePath);
  const contentType = CONTENT_TYPES[path.extname(parsed.relativePath).toLowerCase()];
  if (bytes === null || contentType === undefined) {
    response.writeHead(403, { 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  response.writeHead(200, headers(contentType));
  response.end(bytes);
  return true;
}
