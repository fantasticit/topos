/**
 * 代理例外表里的 CIDR：IPv4（含 macOS 缩写段）与 IPv6，只对 IP 字面量主机生效。
 * 判据落在 `proxyFor` 上——那才是决定走不走代理的地方。
 */
import { describe, expect, it } from 'vitest';

import { noProxyCidrMatches, parseNoProxyCidr } from '@/no-proxy-cidr';
import { proxyFor, type ProxySettings } from '@/route';

const PROXY = 'http://127.0.0.1:7890';

function settingsWith(noProxy: readonly string[]): ProxySettings {
  return { httpProxy: PROXY, httpsProxy: PROXY, noProxy };
}

const viaProxy = (url: string, noProxy: readonly string[]) =>
  proxyFor(new URL(url), settingsWith(noProxy));

describe('例外表的 CIDR 条目', () => {
  it('IPv4 CIDR：段内的 IP 字面量绕过代理，段外照走', () => {
    const noProxy = ['10.0.0.0/8'];

    expect(viaProxy('http://10.1.2.3/', noProxy)).toBeUndefined();
    expect(viaProxy('http://11.1.2.3/', noProxy)).toBe(PROXY);
  });

  it('macOS 缩写段 169.254/16 按右侧补零理解，不是 169.0.0.254', () => {
    const noProxy = ['169.254/16'];

    expect(viaProxy('http://169.254.169.254/', noProxy)).toBeUndefined();
    expect(viaProxy('http://169.0.0.254/', noProxy)).toBe(PROXY);
    expect(viaProxy('http://10.9.9.9/', ['10/8'])).toBeUndefined();
  });

  it('IPv6 CIDR（带不带方括号都认）', () => {
    expect(viaProxy('http://[fe80::1]/', ['fe80::/10'])).toBeUndefined();
    expect(viaProxy('http://[fd12::1]/', ['[fd00::]/8'])).toBeUndefined();
    expect(viaProxy('http://[2001:4860::1]/', ['fe80::/10'])).toBe(PROXY);
  });

  it('IPv4 映射的 IPv6 字面量按内嵌地址对 IPv4 CIDR', () => {
    expect(viaProxy('http://[::ffff:10.0.0.1]/', ['10.0.0.0/8'])).toBeUndefined();
  });

  it('域名主机不参与 CIDR 匹配（不为此解析域名）；主机串只认规范写法', () => {
    expect(viaProxy('http://docs.test/', ['10.0.0.0/8'])).toBe(PROXY);
    expect(noProxyCidrMatches('10.0.0.0/8', '10.1.2')).toBe(false);
  });

  it('写坏的条目不是 CIDR：段越界、前缀越界、非数字', () => {
    expect(parseNoProxyCidr('10.0.0.0/33')).toBeUndefined();
    expect(parseNoProxyCidr('300.1/16')).toBeUndefined();
    expect(parseNoProxyCidr('fe80::/129')).toBeUndefined();
    expect(parseNoProxyCidr('a.b/16')).toBeUndefined();
    expect(parseNoProxyCidr('*.local')).toBeUndefined();
  });
});
