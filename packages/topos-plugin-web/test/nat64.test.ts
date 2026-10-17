/**
 * NAT64 网络自定前缀（RFC 7050）：从 `ipv4only.arpa` 的 AAAA 推前缀、缓存与静默回落，以及
 * 推出的前缀只让地址判定更严、永不放行。
 */
import { describe, expect, it, vi } from 'vitest';

import { createNat64Detector, NAT64_PROBE_NAME, nat64PrefixesFrom } from '@/nat64';
import { routeFor } from '@/route';
import { WebError } from '@/types';
import { classifyAddress } from '@/validate';

/** 一个落在全球单播段里的网络自定前缀（/96）。 */
const NSP_96 = '2001:4860:aaaa:bbbb:0:0';

describe('从 ipv4only.arpa 推前缀', () => {
  it('/96：末 32 位是 192.0.0.170 或 .171', () => {
    const prefixes = nat64PrefixesFrom([`${NSP_96}:c000:aa`, `${NSP_96}:c000:ab`]);

    expect(prefixes).toHaveLength(1);
    expect(prefixes[0]?.length).toBe(96);
  });

  it('/48：按 RFC 6052 跳过 u 字节', () => {
    // 2001:4860:cafe 之后：c0 00 | u=00 | 00 aa
    const prefixes = nat64PrefixesFrom(['2001:4860:cafe:c000:0000:aa00::']);

    expect(prefixes.map((one) => one.length)).toEqual([48]);
  });

  it('不含那两个知名地址、或 u 字节非零、或解析不了的结果不推出前缀', () => {
    expect(
      nat64PrefixesFrom(['2001:4860::1', '不是地址', '2001:4860:cafe:c000:ff00:aa00::']),
    ).toEqual([]);
  });
});

describe('探测与缓存', () => {
  it('解析的是 ipv4only.arpa；缓存期内只解析一次', async () => {
    const resolver = vi.fn(async () => [`${NSP_96}:c000:aa`]);
    const detect = createNat64Detector(resolver, () => 0);

    expect(await detect()).toHaveLength(1);
    expect(await detect()).toHaveLength(1);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(NAT64_PROBE_NAME);
  });

  it('解析失败静默回落为空表，只记 30 秒；随后成功的结果按成功的缓存期记', async () => {
    let clock = 0;
    const resolver = vi
      .fn<(name: string) => Promise<readonly string[]>>()
      .mockRejectedValueOnce(new Error('ENOTFOUND'))
      .mockResolvedValueOnce([`${NSP_96}:c000:aa`]);
    const detect = createNat64Detector(resolver, () => clock);

    expect(await detect()).toEqual([]);
    clock = 31 * 1000;
    expect(await detect()).toHaveLength(1);
    clock += 60 * 1000;
    expect(await detect()).toHaveLength(1);
    expect(resolver).toHaveBeenCalledTimes(2);
  });

  it('成功结果缓存 10 分钟，过期后重新探测', async () => {
    let clock = 0;
    const resolver = vi.fn(async () => [`${NSP_96}:c000:aa`]);
    const detect = createNat64Detector(resolver, () => clock);

    await detect();
    clock = 9 * 60 * 1000;
    await detect();
    expect(resolver).toHaveBeenCalledTimes(1);
    clock = 11 * 60 * 1000;
    await detect();
    expect(resolver).toHaveBeenCalledTimes(2);
  });

  it('选路只在有 IPv6 地址要判时才探测', async () => {
    const detect = vi.fn(async () => []);
    const base = { proxy: { noProxy: [] }, allowFakeIp: false, nat64: detect };

    await routeFor(new URL('http://8.8.8.8/'), { ...base, lookup: async () => [] });
    await routeFor(new URL('https://docs.test/'), {
      ...base,
      lookup: async () => [{ address: '8.8.8.8', family: 4 as const }],
    });
    expect(detect).not.toHaveBeenCalled();
    await routeFor(new URL('http://[2001:4860::1]/'), { ...base, lookup: async () => [] });
    expect(detect).toHaveBeenCalled();
  });
});

describe('推出的前缀只让判定更严', () => {
  const prefixes = nat64PrefixesFrom([`${NSP_96}:c000:aa`]);

  it('前缀内、内嵌内网 IPv4 的地址：不带前缀是公网，带前缀即拒', () => {
    const embedsPrivate = `${NSP_96}:a00:1`; // 10.0.0.1

    expect(classifyAddress(embedsPrivate, false)).toBe('public');
    expect(classifyAddress(embedsPrivate, false, prefixes)).toBe('blocked');
  });

  it('前缀内、内嵌公网 IPv4 的地址照常放行', () => {
    expect(classifyAddress(`${NSP_96}:808:808`, false, prefixes)).toBe('public');
  });

  it('攻击者把内网段答成前缀：内网地址不会因内嵌公网 IPv4 而被放行', () => {
    const hostile = nat64PrefixesFrom(['fd00::c000:aa']);

    expect(classifyAddress('fd00::808:808', false, hostile)).toBe('blocked');
    expect(classifyAddress('::ffff:10.0.0.1', false, nat64PrefixesFrom(['::ffff:c000:aa']))).toBe(
      'blocked',
    );
  });

  it('选路接进了探测：IP 字面量落在探测到的前缀里且内嵌内网地址时拒绝', async () => {
    const options = {
      proxy: { noProxy: [] },
      lookup: async () => [],
      allowFakeIp: false,
    };
    const url = new URL(`http://[${NSP_96}:a00:1]/`);

    await expect(routeFor(url, { ...options, nat64: async () => [] })).resolves.toMatchObject({
      kind: 'direct',
    });
    await expect(routeFor(url, { ...options, nat64: async () => prefixes })).rejects.toBeInstanceOf(
      WebError,
    );
  });

  it('选路接进了探测：域名解析到前缀内的内网合成地址时拒绝', async () => {
    const options = {
      proxy: { noProxy: [] },
      lookup: async () => [{ address: `${NSP_96}:c0a8:1`, family: 6 as const }],
      allowFakeIp: false,
      nat64: async () => prefixes,
    };

    await expect(routeFor(new URL('https://docs.test/'), options)).rejects.toMatchObject({
      code: 'WEB_BLOCKED_URL',
    });
  });
});
