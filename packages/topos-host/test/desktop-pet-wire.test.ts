import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import { withHost } from './support.js';

describe('桌面宠物旧控制面过渡', () => {
  it('停用时桌面控制面不再暴露已安装宠物', async () => {
    await withHost(async (host) => {
      const list = vi.spyOn(host, 'listDesktopPets').mockReturnValue([]);
      await host.process.docs.write(
        'capabilities/disabled.json',
        JSON.stringify({ ids: ['desktop-pet'] }),
      );

      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'desktop.pet.list',
      });

      expect(reply).toMatchObject({ result: [] });
      expect(list).not.toHaveBeenCalled();
    });
  });
});
