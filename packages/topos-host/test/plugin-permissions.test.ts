import { describe, expect, it } from 'vitest';
import { persistPluginPermission, registerPluginPermission } from '@/plugin-permissions.js';
import type { ToposHost } from '@/host.js';

describe('插件权限持久化接缝', () => {
  it('只派给当前宿主与会话，释放后不再调用插件', async () => {
    const host = {} as ToposHost;
    const other = {} as ToposHost;
    const request = {
      type: 'permission' as const,
      violation: { kind: 'host.tool' as const, tool: 'tool', scope: 'fake' },
    };
    const calls: string[] = [];
    const off = registerPluginPermission(host, 'session', async ({ scope }) => {
      calls.push(scope);
      return true;
    });
    expect(await persistPluginPermission(other, 'session', request)).toBe(false);
    expect(await persistPluginPermission(host, 'other', request)).toBe(false);
    expect(await persistPluginPermission(host, 'session', request)).toBe(true);
    off();
    off();
    expect(await persistPluginPermission(host, 'session', request)).toBe(false);
    expect(calls).toEqual(['workspace']);
  });
});
