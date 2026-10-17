/**
 * 用户配置的搜索端点可以是企业内网网关（用户裁决 2026-10-16，修复裁决 Q2 带来的回退；
 * `openspec/changes/topos-web-config-ui` design §3.2「内网网关放行」）。
 *
 * **边界**：
 *  - 只对**用户在配置里填写的搜索端点**生效（`searchRouteOptions` 只在有 `search.baseUrl` 时换判定）；缺省的
 *    DeepSeek 端点与 `web_fetch`（URL 由模型给）的地址校验一字不变——`web_fetch` 根本不经过这里；
 *  - 只多放行 RFC 1918（10/8、172.16/12、192.168/16，含 IPv4 映射写法）与 IPv6 ULA（fc00::/7）；回环、链路本地
 *    （含 169.254.169.254 元数据地址）、未指定、运营商级 NAT、组播、NAT64 包着的地址（含落在探测到的自定前缀——
 *    哪怕前缀本身在 ULA 段——里的地址）等仍按原判定拒绝；
 *  - 只放宽「blocked」这一档：公网、fake-ip 的判定原样沿用；仍只收 https、非 DeepSeek 渠道仍要显式确认
 *    （端点推导不变），代理选择仍是同一个 `routeFor`。
 */
import ipaddr from 'ipaddr.js';

import type { WebSettings } from './config.js';
import { inNat64Prefix, type Nat64Prefix } from './nat64.js';
import type { RouteOptions } from './route.js';
import { classifyAddress, type AddressClassifier } from './validate.js';

/**
 * 落在探测到的 NAT64 自定前缀里的地址一律不放宽：自定前缀可以就在 ULA 段里，外层看是私网、内嵌的却可能是回环
 * 或元数据地址（DNS64 合成）。这种地址照原判定（已按内嵌 IPv4 取更严）处理。
 */
function isPrivateGateway(address: string, nat64Prefixes: readonly Nat64Prefix[]): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(address);
  } catch {
    return false;
  }
  if (parsed.kind() === 'ipv6') {
    const bytes = parsed.toByteArray();
    if (nat64Prefixes.some((prefix) => inNat64Prefix(bytes, prefix))) {
      return false;
    }
  }
  if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
    parsed = (parsed as ipaddr.IPv6).toIPv4Address();
  }
  return parsed.kind() === 'ipv4' ? parsed.range() === 'private' : parsed.range() === 'uniqueLocal';
}

/** 在原判定之上，只把私网段的「blocked」改判为可连。 */
export function privateGatewayClassifier(
  base: AddressClassifier = classifyAddress,
): AddressClassifier {
  return (address, allowFakeIp, nat64Prefixes) => {
    const verdict = base(address, allowFakeIp, nat64Prefixes);
    return verdict === 'blocked' && isPrivateGateway(address, nat64Prefixes ?? [])
      ? 'public'
      : verdict;
  };
}

/** 搜索请求的选路选项：与抓取同一份，用户填写了搜索端点时才换上内网网关判定。 */
export function searchRouteOptions(route: RouteOptions, settings: WebSettings): RouteOptions {
  return settings.searchBaseUrl === undefined
    ? route
    : { ...route, classify: privateGatewayClassifier(route.classify) };
}
