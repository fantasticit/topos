/**
 * 站点 = 协议加主机加端口。这里把一个地址换算成平台审批用的目标，并拒绝不许去的地址。
 *
 * 只认 http / https；云元数据与链路本地地址一律拒绝。本机与内网地址和公网一样走站点审批，
 * 不在这里额外拦。判断只看地址字面（解析后的主机），不做域名解析：域名解析到元数据地址的
 * 情形这里拦不住。
 */
import type { ApprovalMatcher } from '@topos/core';

export type NetworkMatcher = Extract<ApprovalMatcher, { readonly kind: 'network' }>;

export type SiteRefusal = 'not-http' | 'metadata-address';

export type SiteCheck =
  | { readonly ok: true; readonly origin: string; readonly matcher: NetworkMatcher }
  | { readonly ok: false; readonly reason: SiteRefusal };

const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 };

/** 不在链路本地段、但同样是云厂商元数据服务的固定地址与名字。 */
const METADATA_HOSTS = new Set([
  '100.100.100.200',
  'fd00:ec2::254',
  'metadata.google.internal',
  'instance-data.ec2.internal',
]);

/** 169.254.0.0/16。地址的整数、十六进制写法在解析时已归一成点分十进制。 */
const LINK_LOCAL_V4 = /^169\.254\.\d{1,3}\.\d{1,3}$/u;
/** fe80::/10，以及映射成 IPv6 的 169.254.0.0/16（`::ffff:a9fe:xxxx`）。 */
const LINK_LOCAL_V6 = /^(?:fe[89ab][0-9a-f]:|::ffff:a9fe:)/u;

function parse(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

/** 去掉 IPv6 的方括号与域名末尾的点。 */
function bareHost(hostname: string): string {
  return hostname.replace(/^\[(.*)\]$/u, '$1').replace(/\.$/u, '');
}

function isMetadataHost(host: string): boolean {
  return METADATA_HOSTS.has(host) || LINK_LOCAL_V4.test(host) || LINK_LOCAL_V6.test(host);
}

function matcherOf(parsed: URL): NetworkMatcher {
  return {
    kind: 'network',
    protocol: parsed.protocol.replace(/:$/u, ''),
    host: bareHost(parsed.hostname),
    port: parsed.port === '' ? (DEFAULT_PORTS[parsed.protocol] ?? 0) : Number(parsed.port),
  };
}

/** 一个地址能不能去；能去就给出它的站点与审批目标。 */
export function checkSite(url: string): SiteCheck {
  const parsed = parse(url);
  if (parsed === undefined || DEFAULT_PORTS[parsed.protocol] === undefined) {
    return { ok: false, reason: 'not-http' };
  }
  if (isMetadataHost(bareHost(parsed.hostname))) {
    return { ok: false, reason: 'metadata-address' };
  }
  return { ok: true, origin: parsed.origin, matcher: matcherOf(parsed) };
}

/** 已知站点（`协议://主机[:端口]`）的审批目标。 */
export function matcherOfOrigin(origin: string): NetworkMatcher {
  return matcherOf(new URL(origin));
}

/** 审批目标对应的站点；不是站点类目标时没有。 */
export function originOfMatcher(matcher: ApprovalMatcher | undefined): string | undefined {
  if (matcher?.kind !== 'network') {
    return undefined;
  }
  const host = matcher.host.includes(':') ? `[${matcher.host}]` : matcher.host;
  return parse(`${matcher.protocol}://${host}:${String(matcher.port)}`)?.origin;
}
