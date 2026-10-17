/**
 * 用户配置的搜索端点可以是企业内网网关（裁决 2026-10-16，design §3.2「内网网关放行」）：只对该端点放开
 * RFC 1918 与 IPv6 ULA；回环、链路本地（含云元数据地址）、未指定、运营商级 NAT 等仍拒。`web_fetch` 不受影响。
 */
import { describe, expect, it } from 'vitest';

import { webSettingsOf } from '@/config';
import { nat64PrefixesFrom } from '@/nat64';
import { privateGatewayClassifier, searchRouteOptions } from '@/search-gateway';
import { systemLookup } from '@/route';

const allowed = privateGatewayClassifier();

describe('内网网关判定', () => {
  it.each([
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    'fd00::1',
    '::ffff:10.0.0.1',
  ])('私网段放行：%s', (address) => {
    expect(allowed(address, false)).toBe('public');
  });

  it.each([
    '127.0.0.1',
    '::1',
    '169.254.169.254',
    'fe80::1',
    '0.0.0.0',
    '::',
    '100.64.0.1',
    '192.0.2.1',
    '::ffff:127.0.0.1',
    '64:ff9b::a00:1',
    '224.0.0.1',
  ])('其余非公网段仍拒：%s', (address) => {
    expect(allowed(address, false)).toBe('blocked');
  });

  it('落在探测到的 NAT64 自定前缀（ULA 段）里的地址不放宽：内嵌回环与元数据地址仍拒', () => {
    const prefixes = nat64PrefixesFrom(['fd00:64::c000:aa', 'fd00:64::c000:ab']);

    expect([
      allowed('fd00:64::a9fe:a9fe', false, prefixes),
      allowed('fd00:64::7f00:1', false, prefixes),
      allowed('fd00:64::a00:1', false, prefixes),
      allowed('fd00:65::1', false, prefixes),
    ]).toEqual(['blocked', 'blocked', 'blocked', 'public']);
  });

  it('公网与 fake-ip 的判定原样沿用', () => {
    expect([
      allowed('1.1.1.1', false),
      allowed('198.18.0.1', false),
      allowed('198.18.0.1', true),
    ]).toEqual(['public', 'fake-ip', 'public']);
  });
});

describe('搜索请求的选路选项', () => {
  const base = { proxy: { noProxy: [] }, lookup: systemLookup, allowFakeIp: false, pacOnly: false };

  it('只有用户填写了搜索端点时才换上内网网关判定', () => {
    const overridden = searchRouteOptions(
      base,
      webSettingsOf({ search: { baseUrl: 'https://gw.test/m' } }, {}),
    );
    const defaulted = searchRouteOptions(base, webSettingsOf({}, {}));

    expect(overridden.classify?.('10.0.0.5', false)).toBe('public');
    expect(defaulted.classify).toBeUndefined();
  });

  it('其余选路选项（代理、解析、fake-ip）原样沿用，不另起一套', () => {
    const options = searchRouteOptions(
      base,
      webSettingsOf({ search: { baseUrl: 'https://gw.test/m' } }, {}),
    );

    expect({ ...options, classify: undefined }).toEqual({ ...base, classify: undefined });
  });
});
