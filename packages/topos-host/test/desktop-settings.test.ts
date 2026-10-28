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
import fs, { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  desktopConfigFile,
  readDesktopConfig,
  writeDesktopBoolean,
  writeDesktopConfig,
} from '@/desktop-config.js';
import { ToposHost } from '@/host.js';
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

  it('后台运行缺省关闭，客户端通知缺省开启', async () => {
    await withHost(async (host) => {
      const settings = await host.desktopSettings();

      expect([settings.keepAwake, settings.clientNotifications]).toEqual([undefined, undefined]);
    });
  });

  it('记下外观后换一个 Host 实例还能读回来，且不抹掉工作区', async () => {
    await withHost(async (host, home) => {
      await host.rememberWorkspace('ws-b');
      await host.rememberAppearance({
        scheme: 'dark',
        schemePreference: 'system',
        reduceTransparency: true,
        skinId: 'user-aa',
        font: 'Menlo, monospace',
        typeSize: 12,
      });
      const again = new ToposHost({ home, homedir: home, env: {} });
      try {
        const settings = await again.desktopSettings();
        expect([
          settings.workspaceId,
          settings.appearance?.skinId,
          settings.appearance?.scheme,
          settings.appearance?.schemePreference,
          settings.appearance?.reduceTransparency,
        ]).toEqual(['ws-b', 'user-aa', 'dark', 'system', true]);
      } finally {
        again.dispose();
      }
    });
  });

  /*
   * 已移除特性（桌面宠物，design §23.28）留在盘上的字段是用户数据：宿主不再读它们，
   * 读到也不报错；但一次无关的写入不许把它们从盘上抹掉。
   */
  it('类型非法的已知字段留在盘上、读取时忽略，直到写入合法值把它盖掉', async () => {
    await withHost(async (host, home) => {
      mkdirSync(path.dirname(desktopConfigFile(home)), { recursive: true });
      writeFileSync(desktopConfigFile(home), JSON.stringify({ keepAwake: 'yes' }));

      expect((await host.desktopSettings()).keepAwake).toBeUndefined();
      await host.rememberWorkspace('ws-a');
      expect(JSON.parse(readFileSync(desktopConfigFile(home), 'utf8'))).toEqual({
        keepAwake: 'yes',
        workspaceId: 'ws-a',
      });

      writeDesktopBoolean(home, 'keepAwake', true);
      expect(JSON.parse(readFileSync(desktopConfigFile(home), 'utf8')).keepAwake).toBe(true);
    });
  });

  it('写一次配置只读一次盘：已知字段与原样对象出自同一份内容', async () => {
    await withHost(async (_host, home) => {
      mkdirSync(path.dirname(desktopConfigFile(home)), { recursive: true });
      writeFileSync(desktopConfigFile(home), JSON.stringify({ user: 'u1' }));
      const reads = vi.spyOn(fs, 'readFileSync');
      try {
        writeDesktopConfig(home, { workspaceId: 'ws-a' });
        const configReads = reads.mock.calls.filter(([file]) => file === desktopConfigFile(home));
        expect(configReads).toHaveLength(1);
      } finally {
        reads.mockRestore();
      }
      expect(readDesktopConfig(home)).toEqual({ user: 'u1', workspaceId: 'ws-a' });
    });
  });

  it('盘上遗留的桌宠字段读取时忽略，写入别的设置时原样保留', async () => {
    await withHost(async (host, home) => {
      const legacy = {
        petIndependent: true,
        appearance: { scheme: 'dark', petVisible: false, selectedPetId: 'legacy', petScale: 2 },
      };
      mkdirSync(path.dirname(desktopConfigFile(home)), { recursive: true });
      writeFileSync(desktopConfigFile(home), JSON.stringify(legacy));

      const read = await host.desktopSettings();
      expect(read).toEqual({ appearance: { scheme: 'dark' } });

      await host.rememberWorkspace('ws-b');
      await host.rememberAppearance({ font: 'Menlo, monospace' });

      expect(JSON.parse(readFileSync(desktopConfigFile(home), 'utf8'))).toEqual({
        workspaceId: 'ws-b',
        petIndependent: true,
        appearance: {
          scheme: 'dark',
          font: 'Menlo, monospace',
          petVisible: false,
          selectedPetId: 'legacy',
          petScale: 2,
        },
      });
    });
  });
});
