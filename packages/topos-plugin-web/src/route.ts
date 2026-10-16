/**
 * 一次抓取走哪条路：经代理，还是直连到已经校验过的地址。
 *
 * ## 代理
 *
 * 代理地址来自插件配置、环境变量或系统设置（优先级见 `config.ts`）。配了代理、且主机名不在
 * 例外表里时走代理，**由代理连接目标**。走代理前仍在本机解析一次：解析到内网地址即拒，
 * fake-ip 段与解析失败交给代理——开着
 * fake-ip 的机器上，这是唯一能抓到外网的路。
 *
 * 主机名本身是 IP 字面量时先判它：内网字面量一律拒，不交给代理（代理替你去连
 * `http://10.0.0.1` 与直连一样是内网访问）。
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

import { Agent, ProxyAgent, type Dispatcher } from 'undici';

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

/** 一条 `NO_PROXY` 条目命中不命中：`*`、精确主机、`.域名` / `域名` 后缀，可带 `:端口`。 */
function noProxyMatches(entry: string, host: string, port: string): boolean {
  if (entry === '*') {
    return true;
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
}

export interface RouteOptions {
  readonly proxy: ProxySettings;
  readonly lookup: HostLookup;
  readonly allowFakeIp: boolean;
  /** 地址判定；缺省 `classifyAddress`（只放行公网单播）。 */
  readonly classify?: AddressClassifier | undefined;
  readonly pacOnly?: boolean | undefined;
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
  const hostname = bareHostname(url);
  if (isLocalhostName(hostname)) {
    throw new WebError('WEB_BLOCKED_URL', `${hostname} 指向本机，不能抓取。只能抓取公网上的网页。`);
  }
  const literal = isIpLiteral(hostname);
  const classify = options.classify ?? classifyAddress;
  if (literal && classify(hostname, options.allowFakeIp) !== 'public') {
    assertDialable(hostname, [hostname], options);
  }
  const proxy = proxyFor(url, options.proxy);
  if (proxy !== undefined) {
    if (!literal) {
      await assertProxyTargetPublic(hostname, options);
    }
    return { kind: 'proxy', dispatcher: new ProxyAgent(proxy) };
  }
  const addresses = literal ? [literalAddress(hostname)] : await resolveHost(hostname, options);
  assertDialable(
    hostname,
    addresses.map((one) => one.address),
    options,
  );
  return {
    kind: 'direct',
    dispatcher: new Agent({ connect: { lookup: pinnedLookup(addresses) } }),
  };
}

/**
 * 走代理前也在本机解析一次：解析到内网地址的主机名不交给代理（代理替你去连内网与直连一样
 * 是内网访问）。fake-ip 段放行——那正是要靠代理的情形；解析失败也放行，由代理去解析。
 */
async function assertProxyTargetPublic(hostname: string, options: RouteOptions): Promise<void> {
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await options.lookup(hostname);
  } catch {
    return;
  }
  if (addresses.length > 0) {
    assertDialable(
      hostname,
      addresses.map((one) => one.address),
      { ...options, allowFakeIp: true },
    );
  }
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
