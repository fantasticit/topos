import { randomBytes } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { URL } from 'node:url';

import { pluginPackageDigest } from '@topos/plugin-runtime';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

const PREFIX = '/plugin-surface/';
const SESSION_TTL_MS = 5 * 60 * 1_000;
/**
 * 界面资源的 CSP。`style-src` 只认包内样式表与**这一次文档响应**签发的 nonce
 * （design §12.6 裁定 2026-10-09）：组件库的 CSS-in-JS 运行时把样式写进脚本创建的
 * `<style>`，不给 nonce 就整套作废；而放开 `'unsafe-inline'` 等于让任何混进文档的标记
 * 都能带样式进来（CSS 选择器足以把页面里的字逐字外传）。子资源不是文档，CSP 对它们
 * 不生效，因此不带 nonce——nonce 只属于签发它的那一次文档响应。
 */
function cspOf(styleNonce?: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    styleNonce === undefined ? "style-src 'self'" : `style-src 'self' 'nonce-${styleNonce}'`,
    "img-src 'self' data: blob:",
    "font-src 'self' data: blob:",
    "connect-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}
const DOCUMENT_TYPE = 'text/html; charset=utf-8';
const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': DOCUMENT_TYPE,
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
  readonly execution: 'embedded' | 'isolated';
  readonly exportName?: string | undefined;
  readonly lifecycle: 'runtime' | 'management';
  /** 嵌入界面签发时那一代贡献的 generation；续期据它判断贡献是否换代。 */
  readonly contributionGeneration?: number | undefined;
  readonly expiresAt: number;
}

interface HttpRequestLike {
  readonly method?: string | null | undefined;
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>> | undefined;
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

/**
 * 清掉已过期的会话。过期会话本来就被 `liveSession` 拒绝，但从前只在**被访问时**删除——
 * 一个签发后再没人访问的会话（界面关掉、iframe 从未加载）会一直留在表里，长跑的宿主
 * 越积越多。每次签发前顺手清一遍：表的大小因此以「最近一个 TTL 内签发过的会话数」为界。
 */
function sweepExpired(table: Map<string, SurfaceSession>, now: number): void {
  for (const [token, session] of table) {
    if (session.expiresAt <= now) {
      table.delete(token);
    }
  }
}

/** 此刻表里留着的会话数（含尚未清掉的过期项）；供诊断与用例观测表的规模。 */
export function pluginSurfaceSessionCount(host: ToposHost): number {
  return sessionsOf(host).size;
}

function available(state: string, lifecycle: 'runtime' | 'management'): boolean {
  return lifecycle === 'management' || state === 'active' || state === 'degraded';
}

/** 目录里这块界面此刻是否可用：插件与界面都在、且按生命周期判可用。签发与续期共用这一个判据。 */
function availableSurfaceOf(host: ToposHost, pluginId: string, surfaceId: string) {
  const plugin = pluginCatalogOf(host).find((entry) => entry.manifest.id === pluginId);
  const surface = plugin?.manifest.declares.surfaces.find((entry) => entry.id === surfaceId);
  return plugin === undefined ||
    surface === undefined ||
    !available(plugin.state, surface.lifecycle)
    ? undefined
    : { plugin, surface };
}

export function openPluginSurface(
  host: ToposHost,
  pluginId: string,
  surfaceId: string,
): Readonly<{
  path: string;
  nonce: string;
  sessionToken: string;
  expiresAt: number;
  generation: number;
  execution: 'embedded' | 'isolated';
  exportName?: string | undefined;
}> {
  const found = availableSurfaceOf(host, pluginId, surfaceId);
  if (found === undefined) {
    throw new HostError(
      'PLUGIN_SURFACE_UNAVAILABLE',
      '此插件界面当前不可用。请检查插件状态或返回插件页重新启用。',
    );
  }
  const { plugin, surface } = found;
  const execution = surface.execution ?? 'isolated';
  const embedded =
    execution === 'embedded' ? embeddedSurfaceContribution(host, pluginId, surfaceId) : undefined;
  if (
    execution === 'embedded' &&
    (plugin.source !== 'bundled' || embedded === undefined || embedded.entry !== surface.entry)
  ) {
    throw new HostError(
      'PLUGIN_SURFACE_UNAVAILABLE',
      '此插件界面当前不可用。请检查插件状态或返回插件页重新启用。',
    );
  }
  const table = sessionsOf(host);
  const now = Date.now();
  sweepExpired(table, now);
  const token = randomBytes(24).toString('base64url');
  const session: SurfaceSession = Object.freeze({
    token,
    nonce: randomBytes(24).toString('base64url'),
    pluginId,
    surfaceId,
    packageRoot: plugin.packageRoot,
    digest: plugin.digest,
    entry: embedded?.entry ?? surface.entry,
    execution,
    ...(embedded === undefined
      ? {}
      : { exportName: embedded.exportName, contributionGeneration: embedded.generation }),
    lifecycle: surface.lifecycle,
    expiresAt: now + SESSION_TTL_MS,
  });
  table.set(token, session);
  const query = new URLSearchParams({
    nonce: session.nonce,
    generation: '1',
  });
  return Object.freeze({
    path: `${PREFIX}${token}/${surface.entry}?${query.toString()}`,
    nonce: session.nonce,
    sessionToken: token,
    expiresAt: session.expiresAt,
    generation: 1,
    execution,
    ...(embedded === undefined ? {} : { exportName: embedded.exportName }),
  });
}

interface EmbeddedContribution {
  readonly entry: string;
  readonly exportName: string;
  readonly generation: number;
}

function embeddedSurfaceContribution(
  host: ToposHost,
  pluginId: string,
  surfaceId: string,
): EmbeddedContribution | undefined {
  const active = new Set(
    host.pluginContributions?.activePlugins().map((plugin) => `${plugin.id}\0${plugin.generation}`),
  );
  const record = host.pluginContributions
    ?.list('surface')
    .find(
      (candidate) =>
        candidate.plugin.id === pluginId &&
        candidate.id === surfaceId &&
        active.has(`${candidate.plugin.id}\0${candidate.plugin.generation}`),
    );
  if (typeof record?.value !== 'object' || record.value === null) {
    return undefined;
  }
  const value = record.value as Readonly<Record<string, unknown>>;
  return typeof value.entry === 'string' &&
    value.entry.trim() !== '' &&
    typeof value.export === 'string' &&
    value.export.trim() !== ''
    ? { entry: value.entry, exportName: value.export, generation: record.plugin.generation }
    : undefined;
}

function liveSession(host: ToposHost, token: string): SurfaceSession | null {
  const session = sessionsOf(host).get(token);
  if (session === undefined || session.expiresAt <= Date.now()) {
    sessionsOf(host).delete(token);
    return null;
  }
  return session;
}

/**
 * 续期被拒的原因（闭集）。App 只据它诊断，不据它分支——拒绝一律作废该界面（design「续期」）。
 */
type PluginSurfaceRenewalRejection =
  'unknown' | 'expired' | 'unavailable' | 'digest-changed' | 'contribution-changed';

/** 会话签发后，目录与贡献表是否仍是签发时那一份；不是则给出原因。 */
function renewalRejectionOf(
  host: ToposHost,
  session: SurfaceSession,
): Exclude<PluginSurfaceRenewalRejection, 'unknown' | 'expired'> | null {
  const found = availableSurfaceOf(host, session.pluginId, session.surfaceId);
  if (found === undefined) {
    return 'unavailable';
  }
  if (found.plugin.digest !== session.digest) {
    return 'digest-changed';
  }
  if (session.execution === 'embedded') {
    const current = embeddedSurfaceContribution(host, session.pluginId, session.surfaceId);
    if (
      current === undefined ||
      current.generation !== session.contributionGeneration ||
      current.entry !== session.entry ||
      current.exportName !== session.exportName
    ) {
      return 'contribution-changed';
    }
  }
  return null;
}

function rejectRenewal(reason: PluginSurfaceRenewalRejection): never {
  throw new HostError(
    'PLUGIN_SURFACE_RENEWAL_REJECTED',
    '此插件界面的连接已失效，需要重新打开。请关闭后重新打开该界面。',
    { details: { reason } },
  );
}

/**
 * 对**同一枚** token 滑动续期：路径、nonce、token 都不变，只把到期时间推到 `now + TTL`。
 * 界面文档与子资源的地址都带着这枚 token，换一枚新的等于重载界面，所以保留界面只能靠它。
 * 被拒时同时吊销：插件已停用、已升级或贡献已换代的会话不该再活到原到期时间。
 */
export function renewPluginSurface(
  host: ToposHost,
  token: string,
): Readonly<{ expiresAt: number }> {
  const table = sessionsOf(host);
  const session = table.get(token);
  if (session === undefined) {
    return rejectRenewal('unknown');
  }
  const now = Date.now();
  if (session.expiresAt <= now) {
    table.delete(token);
    return rejectRenewal('expired');
  }
  const rejection = renewalRejectionOf(host, session);
  if (rejection !== null) {
    table.delete(token);
    return rejectRenewal(rejection);
  }
  const renewed: SurfaceSession = Object.freeze({ ...session, expiresAt: now + SESSION_TTL_MS });
  table.set(token, renewed);
  return Object.freeze({ expiresAt: renewed.expiresAt });
}

/**
 * 吊销：界面被丢弃（作废、卸载、页面关闭）时由 App 调用，之后资源 404、control 调用被拒。
 * 幂等——未知 token 回 `closed: false` 而不报错，App 不必先确认它还活着。
 */
export function closePluginSurface(host: ToposHost, token: string): Readonly<{ closed: boolean }> {
  return Object.freeze({ closed: sessionsOf(host).delete(token) });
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

function headers(contentType: string, styleNonce?: string): Record<string, string> {
  return {
    'Cache-Control': 'no-store',
    'Content-Type': contentType,
    'Content-Security-Policy': cspOf(styleNonce),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}

/**
 * 子资源的 CORS 许可：隔离界面只答 `null` 源；嵌入界面另允许本机应用源。
 *
 * `sandbox="allow-scripts"` 让文档源变成不透明的 `null`，构建产物里的
 * `<script type="module" crossorigin>`、`<link crossorigin>` 与字体都按 CORS 取，
 * 不答这一句整页一行脚本都不执行。文档本身经导航载入、不需要它，因此不给——
 * 否则任何不透明源页面都能凭地址把文档连同 nonce 读走。别的源、别的路径、拒绝的响应
 * 一律不给。嵌入模式只在 bundled 授信与同代注册通过后签发，允许本机 App 导入该会话
 * 的模块资源；文档与任意远端网页源不在许可中，地址仍是短期、不可猜的会话能力。
 */
function localEmbeddedOrigin(origin: string): boolean {
  if (origin === 'tauri://localhost' || origin === 'http://tauri.localhost') {
    return true;
  }
  try {
    const parsed = new URL(origin);
    return (
      parsed.origin === origin &&
      ['http:', 'https:'].includes(parsed.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
    );
  } catch {
    return false;
  }
}

function subresourceCorsHeaders(
  request: HttpRequestLike,
  execution: SurfaceSession['execution'],
): Record<string, string> {
  const origin = request.headers?.['origin'];
  const allowed =
    origin === 'null' ||
    (execution === 'embedded' && typeof origin === 'string' && localEmbeddedOrigin(origin));
  return allowed && typeof origin === 'string'
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
    : { Vary: 'Origin' };
}

/**
 * 把本次响应的样式 nonce 交给界面：在 `<head>` 起始处插一行
 * `<meta property="csp-nonce" nonce="…">`（与 Vite 的约定同名，界面桥据它给脚本创建的
 * `<style>` 盖上 nonce）。文档其余字节原样交付；没有 `<head>` 就插在最前。
 * nonce 走 `nonce` 属性而不是 `content`：浏览器对带 nonce 的元素做 nonce 隐藏，
 * 标记层面读不到它，只有脚本经 IDL 属性读得到。
 */
function documentWithStyleNonce(bytes: Buffer, styleNonce: string): Buffer {
  const text = bytes.toString('utf8');
  const meta = `<meta property="csp-nonce" nonce="${styleNonce}">`;
  const head = /<head(?:\s[^>]*)?>/iu.exec(text);
  const at = head === null ? 0 : head.index + head[0].length;
  return Buffer.from(`${text.slice(0, at)}${meta}${text.slice(at)}`, 'utf8');
}

async function safeResource(session: SurfaceSession, relativePath: string): Promise<Buffer | null> {
  const contentType = CONTENT_TYPES[path.extname(relativePath).toLowerCase()];
  if (
    contentType === undefined ||
    (await pluginPackageDigest(session.packageRoot).catch(() => null)) !== session.digest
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
  return stat(target)
    .then((info) => (info.isFile() ? readFile(target) : null))
    .catch(() => null);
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
  if (contentType === DOCUMENT_TYPE) {
    // 每次文档响应一枚新 nonce：同一会话地址被重新载入时也不复用上一枚。
    const styleNonce = randomBytes(18).toString('base64url');
    response.writeHead(200, headers(contentType, styleNonce));
    response.end(documentWithStyleNonce(bytes, styleNonce));
    return true;
  }
  response.writeHead(200, {
    ...headers(contentType),
    ...subresourceCorsHeaders(request, parsed.session.execution),
  });
  response.end(bytes);
  return true;
}
