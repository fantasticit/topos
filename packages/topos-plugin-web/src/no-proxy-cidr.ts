/**
 * 代理例外表里的 CIDR 条目（`10.0.0.0/8`、`fe80::/10`，以及 macOS 缺省的缩写段 `169.254/16`）。
 *
 * 只对 IP 字面量主机生效：例外表按主机名判，域名在这里不解析——解析出来的地址决定不了「这个
 * 主机名要不要绕过代理」，而多解析一次就多一个与真正连接时不一致的窗口。
 *
 * **缩写段按 macOS 的写法在右侧补零**（`169.254/16` = `169.254.0.0/16`）。不能直接交给
 * `ipaddr.js` 解析：它按 `inet_aton` 的老规矩把 `169.254` 读成 `169.0.0.254`。
 */
import ipaddr from 'ipaddr.js';

type Address = ipaddr.IPv4 | ipaddr.IPv6;

const IPV4_PART = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/u;

function ipv4Cidr(address: string, bits: number): [ipaddr.IPv4, number] | undefined {
  const parts = address.split('.');
  if (parts.length > 4 || bits > 32 || !parts.every((part) => IPV4_PART.test(part))) {
    return undefined;
  }
  const padded = [...parts, '0', '0', '0'].slice(0, 4).join('.');
  return [ipaddr.IPv4.parse(padded), bits];
}

function ipv6Cidr(address: string, bits: number): [ipaddr.IPv6, number] | undefined {
  const bare = address.replace(/^\[(.*)\]$/u, '$1');
  return bits <= 128 && ipaddr.IPv6.isValid(bare) ? [ipaddr.IPv6.parse(bare), bits] : undefined;
}

/** 一条例外表条目若是 CIDR，解析成 [网络地址, 前缀长度]；不是返回 `undefined`。 */
export function parseNoProxyCidr(entry: string): [Address, number] | undefined {
  const match = /^(.+)\/(\d{1,3})$/u.exec(entry.trim());
  if (match === null) {
    return undefined;
  }
  const address = match[1] ?? '';
  const bits = Number(match[2]);
  return address.includes(':') ? ipv6Cidr(address, bits) : ipv4Cidr(address, bits);
}

function comparable(host: Address, kind: string): Address | undefined {
  if (host.kind() === kind) {
    return host;
  }
  const v6 = host as ipaddr.IPv6;
  return kind === 'ipv4' && host.kind() === 'ipv6' && v6.isIPv4MappedAddress()
    ? v6.toIPv4Address()
    : undefined;
}

/**
 * 一条 CIDR 条目命不命中这个主机。条目不是 CIDR 返回 `undefined`（交给主机名规则去判）；
 * 主机不是 IP 字面量返回 `false`。
 */
export function noProxyCidrMatches(entry: string, host: string): boolean | undefined {
  const cidr = parseNoProxyCidr(entry);
  if (cidr === undefined) {
    return undefined;
  }
  // 只认规范写法：`ipaddr.isValid` 会按 inet_aton 接受 `10.1.2` 一类缩写。经 URL 来的主机名已被
  // 规范成点分四段，这里再收紧一次，免得这个导出函数被别处拿去喂原始串时误判。
  const host4 = ipaddr.IPv4.isValidFourPartDecimal(host);
  if (!host4 && !ipaddr.IPv6.isValid(host)) {
    return false;
  }
  const target = comparable(ipaddr.parse(host), cidr[0].kind());
  return target === undefined ? false : target.match(cidr as [typeof target, number]);
}
