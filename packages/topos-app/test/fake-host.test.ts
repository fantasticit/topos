import { describe, expect, it } from 'vitest';

import { createFakeHost } from './fake-host.js';

describe('createFakeHost', () => {
  it('plugin.call 只接受方法清单中的唯一 owner', async () => {
    const host = createFakeHost();

    await expect(
      host.call('plugin.call', {
        pluginId: '@fixture/files',
        method: 'desktop-pet.pets.list',
        params: {},
      }),
    ).rejects.toMatchObject({
      code: -32602,
      data: { code: 'PLUGIN_CONTROL_OWNER_MISMATCH' },
    });
  });
});
