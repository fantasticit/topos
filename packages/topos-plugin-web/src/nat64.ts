/**
 * NAT64 网络自定前缀的探测（RFC 7050）。
 *
 * 固定认的两个前缀（`64:ff9b::/96`、`64:ff9b:1::/48`，见 `validate.ts`）之外，运营商与企业网可以
 * 给 DNS64 配一个自己的前缀（NSP）。合成地址落在这种前缀里时，地址本身看着是个普通 IPv6——若
 * 前缀恰在全球单播段里，`::a00:1` 结尾（内嵌 10.0.0.1）的地址会被当成公网放行。
 *
 * 探测：解析 `ipv4only.arpa` 的 AAAA。这个名字只有 A 记录（192.0.0.170 / 192.0.0.171），
 * 拿到的 AAAA 必是 DNS64 合成的；在 RFC 6052 的六个嵌入位置里找这两个地址，找到即推出前缀。
 *
 * **推出的前缀只用于更严**：落在里面的地址除了照常判一次，还要把内嵌 IPv4 取出来再判一次，
 * 取两者中更严的结论（`validate.ts`）；它永远不会让一个本来被拒的地址变成放行。于是一个被攻击者
 * 控制的 DNS 把任意段答成前缀，最多让那一段里的部分地址多被拒，不构成旁路。
 *
 * 解析走注入的 resolver（缺省是系统解析，与抓取用的 `dns.lookup` 同一条路），2 秒超时；结果
 * 进程内缓存 10 分钟（网络会换：笔记本从 IPv6-only 网络回到双栈），失败只记 30 秒。失败、超时、没有 AAAA 都
 * 静默回落到空表——即只剩固定前缀。
 */
import { lookup as dnsLookup } from 'node:dns/promises';

import ipaddr from 'ipaddr.js';

export interface Nat64Prefix {
  /** 前缀的完整 16 字节（前缀长度之后补零）。 */
  readonly bytes: readonly number[];
  readonly length: 32 | 40 | 48 | 56 | 64 | 96;
}

/** 解析一个名字的全部 IPv6 地址。注入点：用例给假的。 */
export type Ipv6Resolver = (name: string) => Promise<readonly string[]>;

export const NAT64_PROBE_NAME = 'ipv4only.arpa';
const WELL_KNOWN_IPV4 = ['192.0.0.170', '192.0.0.171'] as const;
const PROBE_TIMEOUT_MS = 2000;
const CACHE_TTL_MS = 10 * 60 * 1000;
/** 探测失败（超时、解析出错）只记 30 秒：一次偶发失败不该让防护缺席十分钟。 */
const FAILURE_TTL_MS = 30 * 1000;

/**
 * RFC 6052 §2.2：各前缀长度下内嵌 IPv4 四个字节的位置。第 64–71 位（字节 8）是保留的 u 字节，
 * 永远跳过。
 */
const EMBEDDED_INDICES: Readonly<Record<Nat64Prefix['length'], readonly number[]>> = {
  32: [4, 5, 6, 7],
  40: [5, 6, 7, 9],
  48: [6, 7, 9, 10],
  56: [7, 9, 10, 11],
  64: [9, 10, 11, 12],
  96: [12, 13, 14, 15],
};

const PREFIX_LENGTHS = [32, 40, 48, 56, 64, 96] as const;

/** 按前缀长度取出内嵌的 IPv4（点分串）。 */
export function embeddedIpv4Of(bytes: readonly number[], length: Nat64Prefix['length']): string {
  return EMBEDDED_INDICES[length].map((index) => String(bytes[index] ?? 0)).join('.');
}

function prefixOf(bytes: readonly number[], length: Nat64Prefix['length']): Nat64Prefix {
  const kept = length / 8;
  return { length, bytes: bytes.map((byte, index) => (index < kept ? byte : 0)) };
}

function samePrefix(a: Nat64Prefix, b: Nat64Prefix): boolean {
  return a.length === b.length && a.bytes.every((byte, index) => byte === b.bytes[index]);
}

/** 从 `ipv4only.arpa` 的 AAAA 结果推出前缀；解析不了的地址跳过。 */
export function nat64PrefixesFrom(addresses: readonly string[]): readonly Nat64Prefix[] {
  const found: Nat64Prefix[] = [];
  for (const address of addresses) {
    if (!ipaddr.IPv6.isValid(address)) {
      continue;
    }
    const bytes = ipaddr.IPv6.parse(address).toByteArray();
    for (const length of PREFIX_LENGTHS) {
      const embedded = embeddedIpv4Of(bytes, length);
      const uByteClear = length === 96 || bytes[8] === 0;
      const candidate = prefixOf(bytes, length);
      if (
        uByteClear &&
        (WELL_KNOWN_IPV4 as readonly string[]).includes(embedded) &&
        !found.some((one) => samePrefix(one, candidate))
      ) {
        found.push(candidate);
      }
    }
  }
  return found;
}

/** 一个 IPv6 地址（16 字节）落不落在前缀里。 */
export function inNat64Prefix(bytes: readonly number[], prefix: Nat64Prefix): boolean {
  const kept = prefix.length / 8;
  return prefix.bytes.slice(0, kept).every((byte, index) => byte === bytes[index]);
}

export const systemIpv6Resolver: Ipv6Resolver = async (name) => {
  const found = await dnsLookup(name, { all: true, family: 6, order: 'verbatim' });
  return found.map((one) => one.address);
};

function withinTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('NAT64 前缀探测超时')), ms);
    timer.unref();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** 探测一次网络自定前缀，进程内缓存；任何失败都答空表。 */
export type Nat64Detector = () => Promise<readonly Nat64Prefix[]>;

export function createNat64Detector(
  resolver: Ipv6Resolver = systemIpv6Resolver,
  now: () => number = Date.now,
): Nat64Detector {
  let cached:
    { readonly prefixes: Promise<readonly Nat64Prefix[]>; at: number; ttl: number } | undefined;
  return () => {
    if (cached === undefined || now() - cached.at >= cached.ttl) {
      const entry = {
        prefixes: Promise.resolve<readonly Nat64Prefix[]>([]),
        at: now(),
        ttl: CACHE_TTL_MS,
      };
      entry.prefixes = withinTimeout(resolver(NAT64_PROBE_NAME), PROBE_TIMEOUT_MS).then(
        nat64PrefixesFrom,
        () => {
          entry.ttl = FAILURE_TTL_MS;
          return [];
        },
      );
      cached = entry;
    }
    return cached.prefixes;
  };
}

/** 产线用的那一个：整个进程共用一份缓存。 */
export const systemNat64Prefixes: Nat64Detector = createNat64Detector();
