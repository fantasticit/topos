/**
 * 抓取前的两道校验：URL 本身（协议、长度、凭据），以及它解析到的地址是不是公网单播。
 *
 * 地址判定用 `ipaddr.js` 的 `range()`，只有 `unicast` 算公网；IPv6 另外还须落在全球单播段
 * 2000::/3 里（见 `GLOBAL_UNICAST_V6`）。两类 IPv6 先还原成内嵌的
 * IPv4 再判：IPv4 映射地址（`::ffff:a.b.c.d`）与 NAT64 前缀（`64:ff9b::/96` 与
 * `64:ff9b:1::/48`，按各自的嵌入位置取）——不还原的话，`::ffff:10.0.0.1` 会被当成一个普通 IPv6 地址，而
 * `64:ff9b::808:808` 这种指向公网的地址又会被整段拒掉。
 *
 * **代理 fake-ip 网段单独一档**（`198.18.0.0/15`）。开着 fake-ip 代理的机器上，本机 DNS 把
 * 所有外部域名都解析到这一段；它在 `ipaddr.js` 里属于 `reserved`，照常判会被一律拒绝，而
 * 拒绝原因写成「非公网地址」时用户不知道该去改代理设置。这里把它分出来，由开关决定放行，
 * 报错写明是 fake-ip。
 *
 * **探测到的 NAT64 网络自定前缀**（`nat64.ts`）只用于更严：落在里面的地址照常判一次，再把内嵌
 * IPv4 取出来判一次，取更严的那个。它不参与「还原后放行」——那只给上面两个固定前缀。
 */
import ipaddr from 'ipaddr.js';

import { embeddedIpv4Of, inNat64Prefix, type Nat64Prefix } from './nat64.js';
import { WebError } from './types.js';

export const MAX_URL_LENGTH = 2048;

/**
 * NAT64 前缀：知名前缀 `64:ff9b::/96`（IPv4 在末 32 位）与本地用途前缀 `64:ff9b:1::/48`
 * （RFC 8215，按 RFC 6052 的 /48 位置嵌入）。其余落在 `rfc6052` 段的地址不还原，照常判为非公网。
 */
const NAT64_WELL_KNOWN = ipaddr.parseCIDR('64:ff9b::/96');
const NAT64_LOCAL_USE = ipaddr.parseCIDR('64:ff9b:1::/48');

/**
 * IPv6 全球单播段（IANA IPv6 地址空间登记表：分配出去的全球单播地址全部在这里）。没有还原成 IPv4
 * 的 IPv6 地址，除了 `range()` 是 `unicast`，还必须落在这一段里才算公网。
 *
 * `ipaddr.js` 把它不认识的段一律叫 `unicast`，其中就有已废弃的 IPv4 兼容写法 `::a.b.c.d`
 * （`::/96`，RFC 4291 §2.5.5.1）：`::7f00:1`、`::a9fe:a9fe` 会被当成公网放行。这里整段只认
 * 2000::/3，`::/8` 的其余部分与未分配的 `4000::/2` 之类一并挡掉，而不是只给 `::/96` 打补丁。
 */
const GLOBAL_UNICAST_V6 = ipaddr.parseCIDR('2000::/3');

/** 代理 fake-ip 模式惯用的网段（RFC 2544 的基准测试段）。 */
const FAKE_IP_RANGE = ipaddr.parseCIDR('198.18.0.0/15');

/** 校验模型给的 URL。不合格抛 `WebError`。 */
export function parseFetchUrl(raw: string): URL {
  if (raw.length > MAX_URL_LENGTH) {
    throw new WebError(
      'WEB_INVALID_URL',
      `URL 超过 ${String(MAX_URL_LENGTH)} 个字符。去掉多余的查询参数后再试。`,
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new WebError(
      'WEB_INVALID_URL',
      'URL 无法解析。请给出以 http:// 或 https:// 开头的完整地址。',
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebError('WEB_INVALID_URL', `只支持 http 与 https，收到的是 ${url.protocol}。`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new WebError('WEB_BLOCKED_URL', 'URL 里不能带用户名或口令。去掉 user:pass@ 部分后再试。');
  }
  return url;
}

/**
 * URL 的主机名：去掉 IPv6 字面量的方括号、去掉末尾的点、转小写。
 *
 * `localhost.` 与 `localhost` 是同一个主机；不去点的话，`NO_PROXY` 与本机名判定都会被它绕过。
 */
export function bareHostname(url: URL): string {
  return url.hostname
    .replace(/^\[(.*)\]$/u, '$1')
    .replace(/\.+$/u, '')
    .toLowerCase();
}

/** `localhost` 与 `*.localhost`（RFC 6761：一律指本机）。 */
export function isLocalhostName(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost');
}

export type AddressVerdict = 'public' | 'fake-ip' | 'blocked';

/** 地址判定的函数形状。产线只用 `classifyAddress`；用例注入别的判定去连本机服务器。 */
export type AddressClassifier = (
  address: string,
  allowFakeIp: boolean,
  nat64Prefixes?: readonly Nat64Prefix[],
) => AddressVerdict;

const SEVERITY: Readonly<Record<AddressVerdict, number>> = { public: 0, 'fake-ip': 1, blocked: 2 };

function stricter(a: AddressVerdict, b: AddressVerdict): AddressVerdict {
  return SEVERITY[b] > SEVERITY[a] ? b : a;
}

/** IPv4 映射与 NAT64 地址还原成内嵌的 IPv4；其余原样。 */
function embeddedAddress(parsed: ipaddr.IPv4 | ipaddr.IPv6): ipaddr.IPv4 | ipaddr.IPv6 {
  if (parsed.kind() === 'ipv4') {
    return parsed;
  }
  const v6 = parsed as ipaddr.IPv6;
  if (v6.isIPv4MappedAddress()) {
    return v6.toIPv4Address();
  }
  const bytes = v6.toByteArray();
  if (v6.match(NAT64_WELL_KNOWN)) {
    return ipaddr.fromByteArray(bytes.slice(12)) as ipaddr.IPv4;
  }
  if (v6.match(NAT64_LOCAL_USE)) {
    // RFC 6052 的 /48 嵌入位置：第 48–63 位与第 72–87 位，中间第 64–71 位是保留的 u 字节。
    return ipaddr.fromByteArray(
      [bytes[6], bytes[7], bytes[9], bytes[10]].map(Number),
    ) as ipaddr.IPv4;
  }
  return v6;
}

function verdictOf(parsed: ipaddr.IPv4 | ipaddr.IPv6, allowFakeIp: boolean): AddressVerdict {
  if (parsed.kind() === 'ipv4' && (parsed as ipaddr.IPv4).match(FAKE_IP_RANGE)) {
    return allowFakeIp ? 'public' : 'fake-ip';
  }
  if (parsed.range() !== 'unicast') {
    return 'blocked';
  }
  if (parsed.kind() === 'ipv6' && !(parsed as ipaddr.IPv6).match(GLOBAL_UNICAST_V6)) {
    return 'blocked';
  }
  return 'public';
}

/**
 * 解析地址串。IPv6 先经 WHATWG URL 规范化再交给 `ipaddr.js`：Node 的 `dns.lookup` 把 `::/96`
 * 写成点分（`::808:808` → `::8.8.8.8`），而 `ipaddr.js` 2.x 把 `::a.b.c.d` 误读成 IPv4 映射地址
 * `::ffff:a.b.c.d`——不规范化，解析结果里的 IPv4 兼容地址会被当映射地址还原后放行。
 * 规范化失败（含带区域标识的地址）抛错，由调用方按拒绝处理。
 */
function parseAddress(address: string): ipaddr.IPv4 | ipaddr.IPv6 {
  if (!address.includes(':')) {
    return ipaddr.parse(address);
  }
  const normalized = new URL(`http://[${address}]/`).hostname.replace(/^\[(.*)\]$/u, '$1');
  return ipaddr.IPv6.parse(normalized);
}

/**
 * 一个地址能不能直连。
 *
 * `allowFakeIp` 只放行 fake-ip 那一段，其余内网地址照旧拒。地址串解析不了按拒绝处理。
 * `nat64Prefixes` 是探测到的网络自定前缀：落在里面的 IPv6 再按内嵌 IPv4 判一次，取更严的。
 */
export function classifyAddress(
  address: string,
  allowFakeIp: boolean,
  nat64Prefixes: readonly Nat64Prefix[] = [],
): AddressVerdict {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = parseAddress(address);
  } catch {
    return 'blocked';
  }
  let verdict = verdictOf(embeddedAddress(parsed), allowFakeIp);
  if (parsed.kind() === 'ipv6') {
    const bytes = parsed.toByteArray();
    for (const prefix of nat64Prefixes) {
      if (inNat64Prefix(bytes, prefix)) {
        const embedded = ipaddr.IPv4.parse(embeddedIpv4Of(bytes, prefix.length));
        verdict = stricter(verdict, verdictOf(embedded, allowFakeIp));
      }
    }
  }
  return verdict;
}

/** 主机名是不是一个 IP 字面量。 */
export function isIpLiteral(hostname: string): boolean {
  return ipaddr.isValid(hostname);
}

/** 系统只有自动代理配置脚本时，抓取失败的报错补这一句。 */
export const PAC_ONLY_NOTE =
  '检测到自动代理配置脚本，暂不支持；请在插件配置中填写代理地址（topos.web.proxy）。';

/** 判一组地址要用的策略。 */
export interface DialPolicy {
  readonly allowFakeIp: boolean;
  /** 地址判定；缺省 `classifyAddress`（只放行公网单播）。 */
  readonly classify?: AddressClassifier | undefined;
  /** 系统只配了自动代理配置脚本（PAC）。 */
  readonly pacOnly?: boolean | undefined;
  /** 探测到的 NAT64 网络自定前缀（`nat64.ts`）；只让判定更严。 */
  readonly nat64Prefixes?: readonly Nat64Prefix[] | undefined;
}

function fakeIpMessage(hostname: string, pacOnly: boolean): string {
  const head = `本机 DNS 把 ${hostname} 解析到代理的 fake-ip 网段（198.18.0.0/15），直连无法抓取。`;
  return pacOnly
    ? `${head}${PAC_ONLY_NOTE}`
    : `${head}没有找到可用的代理设置。请用户在插件配置的 topos.web.proxy 填写代理地址，` +
        '或在 topos.web.fetch 里开启 allowFakeIp。';
}

/**
 * 一组解析结果整体判：任一地址被拒即整体拒绝（攻击者控制的域名可以同时给一个公网地址和
 * 一个内网地址，只看第一个等于没判）。
 */
export function assertDialable(
  hostname: string,
  addresses: readonly string[],
  policy: DialPolicy,
): void {
  if (addresses.length === 0) {
    throw new WebError(
      'WEB_PROVIDER_ERROR',
      `域名 ${hostname} 没有解析到任何地址。请确认 URL 是否正确。`,
    );
  }
  const classify = policy.classify ?? classifyAddress;
  const verdicts = addresses.map((address) =>
    classify(address, policy.allowFakeIp, policy.nat64Prefixes ?? []),
  );
  if (verdicts.includes('blocked')) {
    throw new WebError(
      'WEB_BLOCKED_URL',
      `${hostname} 解析到非公网地址，不能抓取。只能抓取公网上的网页。`,
    );
  }
  if (verdicts.includes('fake-ip')) {
    throw new WebError(
      'WEB_BLOCKED_URL',
      fakeIpMessage(hostname, policy.pacOnly === true),
      'fake-ip',
    );
  }
}
