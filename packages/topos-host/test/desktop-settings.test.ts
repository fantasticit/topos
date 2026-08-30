/**
 * 桌面端**自己的**那点状态：用哪个用户目录、上次开的是哪个工作区。
 *
 * 它与命令行的 `cli/config.json` 摆在对称的位置，**谁也不读谁的**——
 * 让客户端跟着另一个宿主的配置走，就是"app 的行为被命令行决定"，
 * 而它们是两个独立的工作台。
 *
 * 判据只有两条：记得住、以及**不互相抹掉**。第二条是被同类代码坑过的：
 * 只记一次工作区选择的调用若整份覆写，用户名会被悄悄清掉，下次启动换一个
 * 用户目录，界面上一片空白而没有任何解释。
 */
import { describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import type { StoredSkin } from '@topos/plugin-app-theme';
async function themeControl(
  host: ToposHost,
  name: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const reply = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: `@topos/plugin-app-theme.${name}`,
    params,
  });
  if ('error' in reply) {
    throw new Error(reply.error.message);
  }
  return reply.result;
}
import { withHost } from './support.js';

describe('桌面端设置', () => {
  it('没配过时是空的，不是抛错——"还没选过"是正常状态', async () => {
    await withHost(async (host) => {
      expect(await host.desktopSettings()).toEqual({});
    });
  });

  it('记下选中的工作区，再问就报得出来', async () => {
    await withHost(async (host) => {
      await host.rememberWorkspace('ws-b');

      expect((await host.desktopSettings()).workspaceId).toBe('ws-b');
    });
  });

  it('换一个工作区就换一个——记的是最后一次', async () => {
    await withHost(async (host) => {
      await host.rememberWorkspace('ws-a');
      await host.rememberWorkspace('ws-b');

      expect((await host.desktopSettings()).workspaceId).toBe('ws-b');
    });
  });

  it('记下皮肤后换一个 Host 实例还能读回来，且不抹掉工作区', async () => {
    await withHost(async (host, home) => {
      await host.rememberWorkspace('ws-b');
      await themeControl(host, 'skin-save', {
        schemaVersion: 1,
        id: 'user-aa',
        name: '我的主题',
        origin: 'user',
        appearance: 'dark',
        hero: 'data:image/png;base64,aa',
        colors: {
          accent: '#E0B458',
          secondary: '#7A86D8',
          surface: '#171A2E',
          text: '#F0E6C8',
        },
      });
      await themeControl(host, 'appearance-write', {
        scheme: 'dark',
        skinId: 'user-aa',
        font: 'Menlo, monospace',
        typeSize: 12,
      });
      const again = new ToposHost({ home, homedir: home, env: {} });
      try {
        const settings = await again.desktopSettings();
        const skins = (await themeControl(again, 'skin-list')) as readonly StoredSkin[];
        expect([
          settings.workspaceId,
          settings.appearance?.skinId,
          settings.appearance?.scheme,
          skins[0]?.id,
          skins[0]?.hero?.startsWith('data:image/'),
        ]).toEqual(['ws-b', 'user-aa', 'dark', 'user-aa', true]);
      } finally {
        await again.disposeAsync();
      }
    });
  });
});
