/**
 * 状态文字表穷举（S-WEB-06）：每一档都有文字；缺省与可用档不带标记，其余带。判结构，不判措辞。
 */
import { describe, expect, it } from 'vitest';

import { NETWORK_STATUS_KINDS, SEARCH_STATUS_KINDS } from '@/settings-contract';
import { networkStatusCopy, searchStatusCopy } from '@/surface/ui/status-copy';

describe('状态文字表', () => {
  it('搜索十档：只有可用三档是一句说明，其余带标记；只有服务商无法识别带按钮', () => {
    const rows = SEARCH_STATUS_KINDS.map((kind) => {
      const copy = searchStatusCopy({ kind, deepSeekChannel: true, endpointHost: 'h.test' });
      return [kind, copy.tone, copy.tone === 'warn' && copy.resetProvider === true];
    });

    expect(rows.filter(([, tone]) => tone === 'plain').map(([kind]) => kind)).toEqual([
      'ready-default',
      'ready-override',
      'ready-other-channel',
    ]);
    expect(rows.filter(([, , reset]) => reset).map(([kind]) => kind)).toEqual(['provider-unknown']);
  });

  it('网络六档：直连与经代理三档是一句说明，仅 PAC 与地址无效带标记；经代理写出来源', () => {
    const rows = NETWORK_STATUS_KINDS.map((kind) => {
      const copy = networkStatusCopy({ kind, proxy: 'http://127.0.0.1:1', origin: 'env' });
      return [kind, copy.tone, copy.tone === 'plain' && copy.origin !== undefined];
    });

    expect(rows).toEqual([
      ['direct', 'plain', false],
      ['config', 'plain', true],
      ['env', 'plain', true],
      ['system', 'plain', true],
      ['pac-only', 'warn', false],
      ['invalid', 'warn', false],
    ]);
  });

  it('文字里不出现配置键名、环境变量名与错误码', () => {
    const texts = [
      ...SEARCH_STATUS_KINDS.map((kind) =>
        JSON.stringify(searchStatusCopy({ kind, deepSeekChannel: false })),
      ),
      ...NETWORK_STATUS_KINDS.map((kind) =>
        JSON.stringify(networkStatusCopy({ kind, proxy: 'http://127.0.0.1:1', origin: 'system' })),
      ),
    ].join('\n');

    expect(texts).not.toMatch(
      /allowFakeIp|allowNonDeepseekChannel|topos\.web|noProxy|_PROXY|WEB_[A-Z]/u,
    );
  });
});
