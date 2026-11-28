import { expect, it } from 'vitest';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { hostUserPlatform } from '@/plugin-user-runtime.js';
import {
  PLUGIN_USER_PROFILE_CAPABILITY,
  type PluginUserProfileAccess,
} from '@topos/plugin-node-api';

it.each(['李明', undefined])(
  '只读资料来自当前宿主，未设置时不伪造称呼：%s',
  async (displayName) => {
    const host = {
      process: { home: '/tmp/profile' },
      desktopSettings: async () => ({ displayName }),
      env: {},
      userId: 'opaque-id',
    } as unknown as ToposHost;
    const access = hostUserPlatform(host)[
      PLUGIN_USER_PROFILE_CAPABILITY
    ] as PluginUserProfileAccess;
    expect(await access.read()).toEqual({ displayName });
    expect(Object.keys(access)).toEqual(['read']);
    const control = createPluginPlatformContext(host);
    expect(await control.userProfile!.read()).toEqual({ displayName });
  },
);
