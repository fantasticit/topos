import { describe, expect, it } from 'vitest';

import { WebError } from '@/types';
import { assertDialable, classifyAddress, MAX_URL_LENGTH, parseFetchUrl } from '@/validate';

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    return error instanceof WebError ? error.code : 'not-web-error';
  }
}

describe('URL 校验', () => {
  it('只收 http 与 https', () => {
    expect(parseFetchUrl('https://docs.test/a?b=1').hostname).toBe('docs.test');
    expect(codeOf(() => parseFetchUrl('ftp://docs.test/file'))).toBe('WEB_INVALID_URL');
    expect(codeOf(() => parseFetchUrl('file:///etc/passwd'))).toBe('WEB_INVALID_URL');
    expect(codeOf(() => parseFetchUrl('不是地址'))).toBe('WEB_INVALID_URL');
  });

  it('带用户名或口令的拒绝', () => {
    expect(codeOf(() => parseFetchUrl('https://user:pass@docs.test/'))).toBe('WEB_BLOCKED_URL');
    expect(codeOf(() => parseFetchUrl('https://user@docs.test/'))).toBe('WEB_BLOCKED_URL');
  });

  it('长度上限按字符数卡在 2048', () => {
    const base = 'https://docs.test/?q=';
    const exact = base + 'a'.repeat(MAX_URL_LENGTH - base.length);

    expect(parseFetchUrl(exact).hostname).toBe('docs.test');
    expect(codeOf(() => parseFetchUrl(`${exact}a`))).toBe('WEB_INVALID_URL');
  });
});

describe('地址判定', () => {
  it('公网单播放行，内网、环回、链路本地、运营商 NAT 与未指定地址拒绝', () => {
    expect(['8.8.8.8', '2001:4860::8888'].map((one) => classifyAddress(one, false))).toEqual([
      'public',
      'public',
    ]);
    expect(
      [
        '10.0.0.1',
        '127.0.0.1',
        '169.254.1.1',
        '100.64.0.1',
        '0.0.0.0',
        '::1',
        'fe80::1',
        'fc00::1',
      ].map((one) => classifyAddress(one, false)),
    ).toEqual(Array(8).fill('blocked'));
  });

  it('IPv4 映射的 IPv6 按内嵌地址判', () => {
    expect(classifyAddress('::ffff:10.0.0.1', false)).toBe('blocked');
    expect(classifyAddress('::ffff:8.8.8.8', false)).toBe('public');
  });

  /*
   * 已废弃的 IPv4 兼容写法（`::a.b.c.d`，RFC 4291 §2.5.5.1）整段拒，不管内嵌的是什么：
   * `::808:808` 内嵌的是公网地址也拒——只按内嵌 IPv4 再判的实现放得过它，整段拒的放不过。
   */
  it('IPv4 兼容写法（::/96）整段拒，内嵌公网地址也拒', () => {
    expect(
      ['::7f00:1', '::a9fe:a9fe', '::a00:1', '::808:808', '::2', '::ffff'].map((one) =>
        classifyAddress(one, false),
      ),
    ).toEqual(Array(6).fill('blocked'));
  });

  /*
   * Node 的 `dns.lookup` 把 `::/96` 写成点分（`::808:808` → `::8.8.8.8`），而 `ipaddr.js` 把
   * `::a.b.c.d` 误读成 IPv4 映射地址 `::ffff:a.b.c.d`，于是内嵌公网地址的那种被放行。点分写法
   * 必须先规范化再判，结论与十六进制写法一致；真正的映射地址仍按内嵌地址判。
   */
  it('点分写法的 IPv4 兼容地址与十六进制写法同判：一律拒', () => {
    expect(
      ['::8.8.8.8', '::1.2.3.4', '::127.0.0.1', '::169.254.169.254', '0:0:0:0:0:0:8.8.8.8'].map(
        (one) => classifyAddress(one, false),
      ),
    ).toEqual(Array(5).fill('blocked'));
    expect(
      ['::ffff:8.8.8.8', '64:ff9b::8.8.8.8'].map((one) => classifyAddress(one, false)),
    ).toEqual(['public', 'public']);
  });

  /*
   * 公网 IPv6 只认全球单播段 2000::/3（IANA 分配出去的全部在这里）。`ipaddr.js` 把未分配的
   * 段一律叫 unicast，`::/8` 里 ::/96 以外的部分（例如 `::1:0:0`）与 `4000::/2` 都会被它放行。
   */
  it('全球单播段（2000::/3）以外、ipaddr.js 仍叫 unicast 的 IPv6 一律拒', () => {
    expect(
      ['::1:0:0', '0:0:0:1::', '4000::1', '1fff:ffff::1', 'e000::1'].map((one) =>
        classifyAddress(one, false),
      ),
    ).toEqual(Array(5).fill('blocked'));
    // 段的两端：2000:: 与 3fff:... 之内的正当全球单播照常放行。
    expect(
      ['2000::1', '2606:4700:4700::1111', '2400:cb00::1', '3fff:ffff::1'].map((one) =>
        classifyAddress(one, false),
      ),
    ).toEqual(Array(4).fill('public'));
  });

  it('其余内嵌 IPv4 的形式：IPv4 转换（::ffff:0:0:0/96）、6to4、Teredo 整段拒', () => {
    expect(
      [
        '::ffff:0:7f00:1',
        '::ffff:0:808:808',
        '2002:7f00:1::1',
        '2002:808:808::1',
        '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      ].map((one) => classifyAddress(one, false)),
    ).toEqual(Array(5).fill('blocked'));
  });

  it('NAT64 前缀翻回 IPv4 再判：指向内网的拒，指向公网的放', () => {
    expect(classifyAddress('64:ff9b::a00:1', false)).toBe('blocked');
    expect(classifyAddress('64:ff9b::808:808', false)).toBe('public');
  });

  it('本地用途 NAT64（64:ff9b:1::/48）按 /48 嵌入位置取：跳过 u 字节', () => {
    // 10.0.0.1 → 字节 6、7 = 10、0；字节 8 是 u；字节 9、10 = 0、1。
    expect(classifyAddress('64:ff9b:1:a00:0:100::', false)).toBe('blocked');
    // 8.8.8.8 → 64:ff9b:1:808:8:800::
    expect(classifyAddress('64:ff9b:1:808:8:800::', false)).toBe('public');
    // 若按末 32 位去取，这个地址得到 0.0.0.0（被拒）——所以上一条的「放行」区分得开两种取法。
    expect(classifyAddress('64:ff9b:1:c0a8:1:100::', false)).toBe('blocked');
    // 192.0.1.1 → 64:ff9b:1:c000:1:100::。按 /48 位置取得公网地址；把取值位置挪一个字节
    // （例如取 6–9 字节得 192.0.0.1，保留段）或取末 32 位（0.0.0.0）都会判成被拒。
    expect(classifyAddress('64:ff9b:1:c000:1:100::', false)).toBe('public');
  });

  it('fake-ip 网段单独一档，开关只放行这一段', () => {
    expect(classifyAddress('198.18.0.173', false)).toBe('fake-ip');
    expect(classifyAddress('198.19.255.1', false)).toBe('fake-ip');
    expect(classifyAddress('198.18.0.173', true)).toBe('public');
    expect(classifyAddress('10.0.0.1', true)).toBe('blocked');
    expect(classifyAddress('::ffff:198.18.0.5', false)).toBe('fake-ip');
  });

  it('一组地址里有一个被拒就整体拒绝；fake-ip 的报错与内网的报错分得开', () => {
    expect(
      codeOf(() => assertDialable('mixed.test', ['8.8.8.8', '10.0.0.1'], { allowFakeIp: false })),
    ).toBe('WEB_BLOCKED_URL');
    expect(
      codeOf(() => assertDialable('ok.test', ['8.8.8.8'], { allowFakeIp: false })),
    ).toBeUndefined();
    expect(codeOf(() => assertDialable('none.test', [], { allowFakeIp: false }))).toBe(
      'WEB_PROVIDER_ERROR',
    );

    const messageOf = (addresses: string[]): string => {
      try {
        assertDialable('site.test', addresses, { allowFakeIp: false });
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    };
    // fake-ip 的那句必须点出网段，而内网那句不提它：用户据此知道该去改代理还是换地址。
    expect(messageOf(['198.18.0.173'])).toContain('198.18.0.0/15');
    expect(messageOf(['10.0.0.1'])).not.toContain('198.18');
  });
});
