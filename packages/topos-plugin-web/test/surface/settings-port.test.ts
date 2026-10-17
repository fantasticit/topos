/**
 * 配置页端口：三件事各调对应的 control，答复经解码。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  WEB_SETTINGS_READ_METHOD,
  WEB_SETTINGS_RESET_PROVIDER_METHOD,
  WEB_SETTINGS_SAVE_METHOD,
} from '@/settings-contract';
import { createWebSettingsPort } from '@/surface/settings-port';

describe('配置页端口', () => {
  it('读 / 存 / 恢复默认各调一个 control；认不出的字段丢掉', async () => {
    const callControl = vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({
      search: { kind: 'nope', extra: 1 },
      network: { kind: 'env', proxy: 'http://127.0.0.1:1', origin: 'env' },
      form: { noProxy: ['a', 2] },
    }));
    const port = createWebSettingsPort({ callControl });
    const form = {
      endpoint: null,
      allowOtherChannel: false,
      proxy: null,
      noProxy: ['a'],
      allowFakeIp: true,
    };

    const read = await port.read();
    await port.save(form);
    await port.resetProvider();

    expect(callControl.mock.calls.map((call) => call[0])).toEqual([
      WEB_SETTINGS_READ_METHOD,
      WEB_SETTINGS_SAVE_METHOD,
      WEB_SETTINGS_RESET_PROVIDER_METHOD,
    ]);
    expect(callControl.mock.calls[1]).toEqual([WEB_SETTINGS_SAVE_METHOD, form]);
    expect(read.search).toEqual({ kind: 'unbound', deepSeekChannel: false });
    expect(read.form.noProxy).toEqual(['a']);
    expect(read.network.origin).toBe('env');
  });
});
