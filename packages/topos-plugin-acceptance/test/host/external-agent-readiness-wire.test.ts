/**
 * **Agent 运行时插件经通用就绪口子在「插件」页卡片上说出「已启用的运行时程序本机都没找到」**
 * （`topos-plugin-readiness-status` tasks 2.3）。
 *
 * 真实发行目录里的 `@topos/plugin-external-agent`：缺省配置、从未检查时卡片不提示；每个已启用档案的
 * 上一次检查都是「未找到程序」时有 `needsConfig`；经 `plugin.call` 改掉其中一个的程序路径（那条结论随之
 * 作废，变成「不知道」）后消失。宿主不认识这个插件——这一行完全来自插件自报。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readExternalConfig, updateExternalConfig } from '@topos/plugin-external-agent';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const EXTERNAL_PLUGIN = '@topos/plugin-external-agent';
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([EXTERNAL_PLUGIN, '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

async function needsConfigOf(host: ToposHost): Promise<string | undefined> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'plugin.list' });
  const rows = ('result' in reply ? reply.result : []) as readonly {
    readonly id: string;
    readonly enablement: { readonly needsConfig?: string };
  }[];
  return rows.find((row) => row.id === EXTERNAL_PLUGIN)?.enablement.needsConfig;
}

describe('Agent 运行时的就绪自报', () => {
  it('卡片的 needsConfig 只在「每个已启用档案都检查过且都没找到程序」时出现', async () => {
    await withHost(
      async (host) => {
        expect(await needsConfigOf(host)).toBeUndefined();

        // 检查结论来自配置页的刷新按钮（要起子进程）；这里直接写下落盘结论，就绪判据只读它。
        await updateExternalConfig(host.process.docs, (current) => ({
          ...current,
          checks: current.profiles.map((profile) => ({
            profileId: profile.id,
            state: 'not-installed' as const,
            checkedAt: 1,
            guideUrl: '',
          })),
        }));
        expect(await needsConfigOf(host)).toBeDefined();

        const [first] = (await readExternalConfig(host.process.docs)).profiles.filter(
          (profile) => profile.enabled,
        );
        expect(first).toBeDefined();
        const changed = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.call',
          params: {
            pluginId: EXTERNAL_PLUGIN,
            method: 'external-agent.upsert',
            params: { profile: { ...first, command: '/opt/elsewhere/codex' } },
          },
        });
        expect('result' in changed).toBe(true);
        // 改了程序路径，那条「未找到」随之作废；它现在是「不知道」，卡片不再断言缺程序。
        expect(await needsConfigOf(host)).toBeUndefined();
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });
});
