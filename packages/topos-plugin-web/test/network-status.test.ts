/**
 * 「网络连接」状态行六档（design §2.2）与代理地址脱敏：读的是运行时同一个 `webSettingsOf` 的结果。
 */
import { describe, expect, it } from 'vitest';

import { webSettingsOf } from '@/config';
import { maskProxyUrl, networkStatusOf } from '@/network-status';
import { NETWORK_STATUS_KINDS } from '@/settings-contract';

describe('「网络连接」状态行判档', () => {
  it('六档：直连 / 插件配置 / 环境变量 / 系统设置 / 仅 PAC / 地址无效', () => {
    const rows = [
      networkStatusOf(webSettingsOf({}, {})),
      networkStatusOf(webSettingsOf({ proxy: 'http://127.0.0.1:7890' }, {})),
      networkStatusOf(webSettingsOf({}, { HTTPS_PROXY: 'http://127.0.0.1:3128' })),
      networkStatusOf(
        webSettingsOf(
          {},
          {},
          {
            kind: 'proxy',
            settings: { httpsProxy: 'http://127.0.0.1:8080', noProxy: [] },
          },
        ),
      ),
      networkStatusOf(webSettingsOf({}, {}, { kind: 'pac' })),
      networkStatusOf(webSettingsOf({}, { HTTPS_PROXY: 'socks5://127.0.0.1:7891' })),
    ];

    expect(rows.map((row) => [row.kind, row.origin])).toEqual([
      ['direct', undefined],
      ['config', 'config'],
      ['env', 'env'],
      ['system', 'system'],
      ['pac-only', undefined],
      ['invalid', 'env'],
    ]);
    expect(new Set(rows.map((row) => row.kind))).toEqual(new Set(NETWORK_STATUS_KINDS));
  });

  it('HTTP 与 HTTPS 两个地址里任一不是 http(s) 即无效，报出的是那一个', () => {
    const row = networkStatusOf(
      webSettingsOf({}, { HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'socks5://127.0.0.1:2' }),
    );

    expect([row.kind, row.proxy]).toEqual(['invalid', 'socks5://127.0.0.1:2']);
  });

  it('状态行里的代理地址口令一律脱敏', () => {
    const row = networkStatusOf(webSettingsOf({ proxy: 'http://user:secret@127.0.0.1:7890' }, {}));

    expect(row.proxy).toBe('http://***@127.0.0.1:7890');
  });
});

describe('代理地址脱敏', () => {
  it.each([
    ['http://user:secret@127.0.0.1:7890', 'http://***@127.0.0.1:7890'],
    ['http://token@127.0.0.1:7890/', 'http://***@127.0.0.1:7890/'],
    ['http://127.0.0.1:7890', 'http://127.0.0.1:7890'],
    // 解析不了、或解析出错的写法照样不露口令（评审实测过的三种）。
    ['user:secret@127.0.0.1:8080', '***@127.0.0.1:8080'],
    ['http://user:p@secret@127.0.0.1:8080', 'http://***@127.0.0.1:8080'],
    ['http://user:pa/secret@127.0.0.1:8080', 'http://***@127.0.0.1:8080'],
    ['127.0.0.1:7890', '127.0.0.1:7890'],
  ])('%s', (raw, masked) => {
    expect(maskProxyUrl(raw)).toBe(masked);
    expect(maskProxyUrl(raw)).not.toContain('secret');
  });
});
