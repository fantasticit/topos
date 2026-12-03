import { describe, expect, it } from 'vitest';
import { checkSite, matcherOfOrigin, originOfMatcher } from '@/authority/site.js';

describe('站点 = 协议加主机加端口', () => {
  it('同一站点的不同路径算出同一个审批目标，端口不同就是另一个站点', () => {
    const first = checkSite('http://127.0.0.1:8001/a?x=1#top');
    const second = checkSite('http://127.0.0.1:8001/b');
    const other = checkSite('http://127.0.0.1:8002/a');
    expect(first).toEqual({
      ok: true,
      origin: 'http://127.0.0.1:8001',
      matcher: { kind: 'network', protocol: 'http', host: '127.0.0.1', port: 8001 },
    });
    expect(second).toEqual(first);
    expect(other).toMatchObject({ ok: true, origin: 'http://127.0.0.1:8002' });
  });

  it('缺省端口按协议补齐，主机名大小写归一', () => {
    expect(checkSite('https://LOCALHOST/x')).toMatchObject({
      origin: 'https://localhost',
      matcher: { protocol: 'https', host: 'localhost', port: 443 },
    });
    expect(checkSite('http://localhost/')).toMatchObject({ matcher: { port: 80 } });
  });

  it('审批目标与站点可以互相换算', () => {
    for (const origin of ['http://127.0.0.1:8001', 'https://localhost', 'http://[::1]:9000']) {
      expect(originOfMatcher(matcherOfOrigin(origin))).toBe(origin);
    }
    expect(originOfMatcher(undefined)).toBeUndefined();
    expect(originOfMatcher({ kind: 'exact-call', toolId: 'x', inputHash: 'y' })).toBeUndefined();
  });
});

describe('不许去的地址', () => {
  it.each([
    'file:///etc/passwd',
    'chrome://settings',
    'javascript:alert(1)',
    'data:text/html,hi',
    'about:blank',
    'ftp://127.0.0.1/x',
    'not a url',
    '',
  ])('只认 http 与 https：%s', (url) => {
    expect(checkSite(url)).toEqual({ ok: false, reason: 'not-http' });
  });

  it.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://169.254.0.1/',
    // 同一个地址的整数与十六进制写法，解析后仍是链路本地地址。
    'http://2852039166/',
    'http://0xa9fea9fe/',
    'http://[fe80::1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://[fd00:ec2::254]/',
    'http://100.100.100.200/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://METADATA.google.internal./',
  ])('拒绝云元数据与链路本地地址：%s', (url) => {
    expect(checkSite(url)).toEqual({ ok: false, reason: 'metadata-address' });
  });

  it.each([
    'http://127.0.0.1:3000/',
    'http://localhost:5173/',
    'http://192.168.1.10/',
    'http://10.0.0.8/',
  ])('本机与内网地址不额外拦：%s', (url) => {
    expect(checkSite(url)).toMatchObject({ ok: true });
  });
});
