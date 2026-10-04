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
});
