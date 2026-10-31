/**
 * 一次抓取走哪条路：经代理，还是直连到已经校验过的地址。
 *
 * ## 代理
 *
 * 代理地址来自插件配置、环境变量或系统设置（优先级见 `config.ts`），用 undici 的 `ProxyAgent`，
 * 例外表（`NO_PROXY` 一类）由本文件自己判。配了代理、且主机名不在例外表里时走代理。
 * 走代理前仍在本机解析一次：
 *
 *  - 任一地址非公网即拒（代理替你去连内网与直连一样是内网访问）；
 *  - 全是公网地址：让代理 CONNECT 到第一个已校验的 IP，Host 头与 TLS SNI 仍用原主机名；
 *  - fake-ip 段或解析失败：把主机名交给代理，由代理解析——开着 fake-ip 的机器上，这是唯一能
 *    抓到外网的路。
 *
 * 主机名本身是 IP 字面量时先判它：内网字面量一律拒；`localhost` / `*.localhost` 一律拒。
 *
 * ### 代理路径的残余风险（只能靠代理自身的规则兜）
 *
 *  - fake-ip 环境下本机解析形同虚设：任何域名都解析到 198.18.0.0/15，于是一个指向内网（或代理
 *    所在机器 127.0.0.1）的域名照样经代理被连上；
 *  - 本机解析失败即放行：对本机与对代理分别作答的 DNS（或只有代理解析得出的内网名）可以利用它；
 *  - 交给代理解析时，本机与代理两次解析之间可以换答案（DNS 重绑定），本机的校验管不到代理那一次。
 *
 * ## 直连：解析一次，连接固定到这次的结果
 *
 * 本机解析一次（`all` + `verbatim`），整组地址过 `assertDialable`，然后用 undici 的
 * `Agent({ connect: { lookup } })` 把连接钉在这组地址上。连接时不再解析，否则域名在
 * 「校验」与「连接」之间换一个答案（DNS 重绑定）就能绕过校验。主机名保持原样，Host 头与
 * TLS SNI 用的仍是它。
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';

import type { Dispatcher } from 'undici';

import { noProxyCidrMatches } from './no-proxy-cidr.js';
import { systemNat64Prefixes, type Nat64Detector, type Nat64Prefix } from './nat64.js';
import { WebError } from './types.js';
import {
  assertDialable,
  bareHostname,
  classifyAddress,
  isIpLiteral,
  isLocalhostName,
  type AddressClassifier,
} from './validate.js';

export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

/** 解析一个主机名的全部地址。注入点：用例给假的，产线走 `dns.lookup`。 */
export type HostLookup = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export const systemLookup: HostLookup = async (hostname) => {
  const found = await dnsLookup(hostname, { all: true, order: 'verbatim' });
  return found.map((one) => ({ address: one.address, family: one.family === 6 ? 6 : 4 }));
};

export interface ProxySettings {
  readonly httpProxy?: string | undefined;
  readonly httpsProxy?: string | undefined;
  readonly noProxy: readonly string[];
}

function envValue(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): string | undefined {
  const value = env[name] ?? env[name.toLowerCase()];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

/** 从环境变量读代理设置。 */
export function proxySettingsOf(env: Readonly<Record<string, string | undefined>>): ProxySettings {
  const noProxy = (envValue(env, 'NO_PROXY') ?? '')
    .split(/[,\s]+/u)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  return {
    httpProxy: envValue(env, 'HTTP_PROXY'),
    httpsProxy: envValue(env, 'HTTPS_PROXY'),
    noProxy,
  };
}

function defaultPort(url: URL): string {
  if (url.port !== '') {
    return url.port;
  }
  return url.protocol === 'https:' ? '443' : '80';
}

/**
 * 一条 `NO_PROXY` 条目命中不命中：`*`、精确主机、`.域名` / `域名` 后缀，可带 `:端口`；
 * CIDR 条目（含 macOS 缩写段）对 IP 字面量主机生效（`no-proxy-cidr.ts`）。
 */
function noProxyMatches(entry: string, host: string, port: string): boolean {
  if (entry === '*') {
    return true;
  }
  const cidr = noProxyCidrMatches(entry, host);
  if (cidr !== undefined) {
    return cidr;
  }
  const portAt = entry.lastIndexOf(':');
  const hasPort = portAt > 0 && /^\d+$/u.test(entry.slice(portAt + 1)) && !entry.includes(']');
  const entryHost = (hasPort ? entry.slice(0, portAt) : entry).replace(/^\*?\./u, '');
  if (hasPort && entry.slice(portAt + 1) !== port) {
    return false;
  }
  return host === entryHost || host.endsWith(`.${entryHost}`);
}

/** 这个 URL 该不该走代理；该走就返回代理地址。 */
export function proxyFor(url: URL, settings: ProxySettings): string | undefined {
  const proxy = url.protocol === 'https:' ? settings.httpsProxy : settings.httpProxy;
  if (proxy === undefined) {
    return undefined;
  }
  const host = bareHostname(url).toLowerCase();
  const port = defaultPort(url);
  return settings.noProxy.some((entry) => noProxyMatches(entry, host, port)) ? undefined : proxy;
}

type LookupCallback = (
  error: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/** 交给 `net.connect` 的 lookup：不查 DNS，只交出已校验的那组地址。 */
export function pinnedLookup(addresses: readonly ResolvedAddress[]) {
  return (_hostname: string, options: unknown, callback: LookupCallback): void => {
    const all =
      typeof options === 'object' && options !== null && 'all' in options && options.all === true;
    const first = addresses[0];
    if (all || first === undefined) {
      callback(
        null,
        addresses.map((one) => ({ address: one.address, family: one.family })),
      );
      return;
    }
    callback(null, first.address, first.family);
  };
}

export interface Route {
  readonly kind: 'proxy' | 'direct';
  readonly dispatcher: Dispatcher;
  /**
   * 经代理时让代理连这个已校验的地址（CONNECT 到 IP），而不是把主机名交给代理再解析一次。
   * 请求地址换成这个 IP，Host 头与 TLS SNI 仍用原主机名。缺席即由代理解析（fake-ip、本机解析失败）。
   */
  readonly connectTo?: ResolvedAddress | undefined;
}

export interface RouteOptions {
  readonly proxy: ProxySettings;
  readonly lookup: HostLookup;
  readonly allowFakeIp: boolean;
  /** 地址判定；缺省 `classifyAddress`（只放行公网单播）。 */
  readonly classify?: AddressClassifier | undefined;
  readonly pacOnly?: boolean | undefined;
  /** NAT64 网络自定前缀的探测（`nat64.ts`）；缺省用进程共享的系统探测。只在有 IPv6 地址要判时调用。 */
  readonly nat64?: Nat64Detector | undefined;
}

/** 判一组地址时的选项：探测结果已经取到（没有 IPv6 地址时不探测，答空表）。 */
type ResolvedRouteOptions = RouteOptions & { readonly nat64Prefixes: readonly Nat64Prefix[] };

/**
 * NAT64 探测按需做：待判地址里有 IPv6 才去取（命中进程缓存时不发请求）。IPv4 字面量、
 * 只解析到 IPv4 的主机名都不为它多等一次 DNS。
 */
async function withNat64(
  options: RouteOptions,
  addresses: readonly string[],
): Promise<ResolvedRouteOptions> {
  const needed = addresses.some((address) => address.includes(':'));
  const nat64Prefixes = needed ? await (options.nat64 ?? systemNat64Prefixes)() : [];
  return { ...options, nat64Prefixes };
}

function literalAddress(hostname: string): ResolvedAddress {
  return { address: hostname, family: hostname.includes(':') ? 6 : 4 };
}

/**
 * 给一个 URL 选路并造好 dispatcher。内网地址、fake-ip（开关关着时）在这里抛 `WebError`。
 *
 * 同一个 dispatcher 用于这个源的全部同源重定向：重定向不换主机，也就不再解析。
 */
export async function routeFor(url: URL, options: RouteOptions): Promise<Route> {
  // 用到才载入：这个包有几十个文件，而启动时根本不发请求。
  const { Agent, ProxyAgent } = await import('undici');
  const hostname = bareHostname(url);
  if (isLocalhostName(hostname)) {
    throw new WebError('WEB_BLOCKED_URL', `${hostname} 指向本机，不能抓取。只能抓取公网上的网页。`);
  }
  const literal = isIpLiteral(hostname);
  if (literal) {
    const policy = await withNat64(options, [hostname]);
    const classify = options.classify ?? classifyAddress;
    if (classify(hostname, options.allowFakeIp, policy.nat64Prefixes) !== 'public') {
      assertDialable(hostname, [hostname], policy);
    }
  }
  const proxy = proxyFor(url, options.proxy);
  if (proxy !== undefined) {
    const connectTo = literal ? undefined : await proxyConnectTarget(hostname, options);
    return {
      kind: 'proxy',
      dispatcher: new ProxyAgent({ uri: proxy, requestTls: { servername: hostname } }),
      ...(connectTo === undefined ? {} : { connectTo }),
    };
  }
  const addresses = literal ? [literalAddress(hostname)] : await resolveHost(hostname, options);
  const found = addresses.map((one) => one.address);
  assertDialable(hostname, found, await withNat64(options, found));
  return {
    kind: 'direct',
    dispatcher: new Agent({ connect: { lookup: pinnedLookup(addresses) } }),
  };
}

/**
 * 走代理前也在本机解析一次：解析到内网地址的主机名不交给代理（代理替你去连内网与直连一样
 * 是内网访问）。全部是公网地址时返回第一个，让代理连这个 IP；fake-ip 段与解析失败返回
 * `undefined`，由代理去解析——那正是要靠代理的情形。
 */
async function proxyConnectTarget(
  hostname: string,
  routeOptions: RouteOptions,
): Promise<ResolvedAddress | undefined> {
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await routeOptions.lookup(hostname);
  } catch {
    return undefined;
  }
  if (addresses.length === 0) {
    return undefined;
  }
  const options = await withNat64(
    routeOptions,
    addresses.map((one) => one.address),
  );
  assertDialable(
    hostname,
    addresses.map((one) => one.address),
    { ...options, allowFakeIp: true },
  );
  const classify = options.classify ?? classifyAddress;
  const allPublic = addresses.every(
    (one) => classify(one.address, false, options.nat64Prefixes) === 'public',
  );
  return allPublic ? addresses[0] : undefined;
}

async function resolveHost(
  hostname: string,
  options: RouteOptions,
): Promise<readonly ResolvedAddress[]> {
  try {
    return await options.lookup(hostname);
  } catch (error) {
    throw new WebError(
      'WEB_PROVIDER_ERROR',
      `解析域名 ${hostname} 失败（${error instanceof Error ? error.message : String(error)}）。请确认 URL 是否正确。`,
    );
  }
}

/** 经代理且已校验出地址时，请求打到那个 IP，Host 头保留原主机名（SNI 由 dispatcher 管）。 */
export function wireTarget(url: URL, route: Route): { readonly url: URL; readonly host?: string } {
  const pinned = route.connectTo;
  if (pinned === undefined) {
    return { url };
  }
  const target = new URL(url);
  target.hostname = pinned.family === 6 ? `[${pinned.address}]` : pinned.address;
  return { url: target, host: url.host };
}
