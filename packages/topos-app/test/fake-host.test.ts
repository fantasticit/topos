import { describe, expect, it } from 'vitest';

import { createFakeHost } from './fake-host.js';

describe('createFakeHost', () => {
  it('旧桌面宠物专用路由保持 fail-closed', async () => {
    const host = createFakeHost();

    await expect(host.call('desktop.pet.list')).rejects.toMatchObject({
      code: -32601,
      data: { code: 'UNKNOWN_METHOD' },
    });
  });

  it('plugin.call 只接受方法清单中的唯一 owner', async () => {
    const host = createFakeHost();

    await expect(
      host.call('plugin.call', {
        pluginId: '@topos/plugin-artifact',
        method: 'library.search',
        params: {},
      }),
    ).rejects.toMatchObject({
      code: -32602,
      data: { code: 'PLUGIN_CONTROL_OWNER_MISMATCH' },
    });
  });
});
