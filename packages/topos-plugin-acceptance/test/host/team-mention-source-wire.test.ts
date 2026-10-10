/**
 * **Wire**：通用 `@` 候选提供者（design §23.22）穿过真目录、真 Host 与 App 的平台代码。
 *
 * 真 Team 插件在 manifest 里登记一份 `@` 候选来源；Host `plugin.list` 把它投影给 App，App 的目录
 * 解析 → 来源集合 → 按 owner 显式调用 `plugin.call` → Team 的列举 control → 候选节。撤销插件之后
 * 那一份来源的调用失败、整节落空（fail-closed），不留上一代的候选。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, withHost } from '@host-test/support.js';
import { pluginCatalogRowsOf } from '@topos/app/plugin-catalog';
import { mentionSourcesOf } from '@topos/app/mention-source-model';
import { listMentionSections } from '@topos/app/mention-sources';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const TEAM = '@topos/plugin-team';

function bridgeOf(host: ToposHost) {
  let id = 0;
  return {
    async call(method: string, params?: Record<string, unknown>): Promise<unknown> {
      id += 1;
      const reply = await dispatchControl(host, { jsonrpc: '2.0', id, method, params });
      if (!('result' in reply)) {
        throw new Error(JSON.stringify(reply));
      }
      return reply.result;
    },
  };
}

describe('`@` 候选提供者穿真 Host', () => {
  it('Team 登记的来源经 plugin.list 进 App，按 owner 调用列出当前召唤那一组的执行成员；撤销即落空', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set([TEAM, '@topos/plugin-work']));
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          const bridge = bridgeOf(host);
          await bridge.call('plugin.call', {
            pluginId: TEAM,
            method: 'team.save',
            params: {
              workspaceId: 'w1',
              config: {
                name: 'quality-team',
                displayName: '质量小队',
                description: '验证 @ 候选',
                charter: '先验证，再交付。',
                leader: 'lead-agent',
                members: [{ name: 'reviewer', expert: 'review-agent' }],
              },
            },
          });
          const sources = mentionSourcesOf(pluginCatalogRowsOf(await bridge.call('plugin.list')));
          expect(sources).toEqual([
            {
              owner: TEAM,
              id: 'squad-roster',
              title: '当前小队成员',
              hint: '小队成员',
              list: 'team.mentions.list',
            },
          ]);
          const scope = {
            workspaceId: 'w1',
            sessionId: 's1',
            summon: { provider: TEAM, id: 'quality-team' },
          };
          const sections = await listMentionSections(bridge, sources, scope);
          expect(sections.map((one) => one.candidates.map((candidate) => candidate.id))).toEqual([
            ['review-agent'],
          ]);
          expect(sections[0]?.candidates[0]).toMatchObject({
            owner: TEAM,
            label: expect.any(String),
            detail: '@review-agent · 小搭内置',
          });

          await plugins.host.revoke();
          expect(await listMentionSections(bridge, sources, scope)).toEqual([]);
        },
        { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
      );
    } finally {
      await plugins.dispose();
    }
  });
});
