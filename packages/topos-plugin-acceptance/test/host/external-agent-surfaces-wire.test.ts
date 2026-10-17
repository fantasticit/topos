/**
 * External Agent 的界面迁成它自己的隔离界面后穿过真实 Host 进 App（硬切 C8-6，design §23.15）：
 *
 * - 目录里八块界面都在、都交付得出页面：「Agent 运行时」页面、设置里的「Agent 对话」、「任务监控」页签里
 *   排在「任务」之后的「Agent 运行」分区、只由本插件界面打开的详情面板（不进工作栏）、轮次脚注卡与输入框
 *   三处扩展；带界面会话的 `plugin.call` 落得到 owner；
 * - `@` 候选来源作为收件人登记，列出已启用的本机运行时；
 * - 停用 External：`@` 列表底部那一行按目录上的显示名说话，来源本身不再列出。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  activeCatalogSurfaces,
  catalogInspectorSurfaces,
  pluginCatalogRowsOf,
  pluginSettingsPanesOf,
} from '@topos/app/plugin-catalog';
import {
  dormantMentionSourcesOf,
  dormantMentionTextOf,
  mentionSourcesOf,
} from '@topos/app/mention-source-model';
import { listMentionSections } from '@topos/app/mention-sources';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { servePluginSurface } from '@/plugin-surface.js';
import { openWorkspace, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const EXTERNAL = '@topos/plugin-external-agent';

/** `plugin.list` 每一行的启用栏 → App `@` 来源要的开关表（与 App 的 `capabilityRowsOf` 同一投影）。 */
function switchesOf(rows: unknown): { packageName: string; enabled: boolean }[] {
  return (rows as { id: string; enablement: { enabled: boolean } }[]).map((row) => ({
    packageName: row.id,
    enabled: row.enablement.enabled,
  }));
}
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  // 可选依赖一并装上：缺了它们 owner 照样是 active，但依赖它们的那部分界面不在，判不出界面是否全部接上。
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      EXTERNAL,
      '@topos/plugin-work',
      '@topos/plugin-artifact',
      '@topos/plugin-team',
      '@topos/plugin-subagent',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

async function rpc(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: method, method, params });
  if (!('result' in reply)) {
    throw new Error(`${method} 失败：${JSON.stringify(reply)}`);
  }
  return reply.result;
}

function served() {
  const probe: { status?: number } = {};
  return {
    probe,
    response: {
      setHeader() {
        return this;
      },
      writeHead(status: number) {
        probe.status = status;
        return this;
      },
      end() {
        return this;
      },
    },
  };
}

describe('External 的界面穿真 Host 进 App', () => {
  it('八块界面都在目录里、都交付得出页面；分区排在「任务」之后，详情面板不进工作栏', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        const rows = pluginCatalogRowsOf(await rpc(host, 'plugin.list'));
        const owner = rows.find((row) => row.id === EXTERNAL);
        expect(owner?.state).toBe('active');
        expect(owner?.capability.title).toBe('Agent 运行时');
        expect(owner?.surfaces.map((one) => [one.id, one.slot])).toEqual([
          ['agent-runtimes', 'settings'],
          ['agent-conversation', 'settings'],
          ['agent-runs', 'conversation-inspector'],
          ['task-details', 'conversation-overlay'],
          ['turn-footer', 'transcript-card'],
          ['grant-row', 'composer-addon'],
          ['session-identity', 'composer-addon'],
          ['session-directory', 'composer-addon'],
        ]);
        expect(catalogInspectorSurfaces(rows).find((one) => one.id === 'agent-runs')).toMatchObject(
          {
            order: 150,
            visibleWhen: 'when-active',
          },
        );
        expect(pluginSettingsPanesOf(rows).map(({ key }) => key)).toContain(
          `plugin:${EXTERNAL}:agent-conversation`,
        );
        expect(
          activeCatalogSurfaces(rows, 'conversation-overlay').find(
            (one) => one.id === 'task-details',
          ),
        ).toMatchObject({ launch: 'surface' });
        expect(
          activeCatalogSurfaces(rows, 'composer-addon').map((one) => [
            one.id,
            one.composerPlacement,
            one.composerVisibility,
          ]),
        ).toEqual([
          ['grant-row', 'bottom', 'addressed'],
          ['session-identity', 'top', 'held'],
          ['session-directory', undefined, 'held'],
        ]);

        for (const surface of owner?.surfaces ?? []) {
          const session = (await rpc(host, 'plugin.surface.open', {
            pluginId: EXTERNAL,
            surfaceId: surface.id,
          })) as { readonly path: string; readonly sessionToken: string };
          const page = served();
          expect(
            await servePluginSurface(
              host,
              { method: 'GET' },
              page.response,
              new URL(session.path, 'http://127.0.0.1'),
            ),
          ).toBe(true);
          expect([surface.id, page.probe.status]).toEqual([surface.id, 200]);
        }
        const session = (await rpc(host, 'plugin.surface.open', {
          pluginId: EXTERNAL,
          surfaceId: 'agent-runtimes',
        })) as { readonly sessionToken: string };
        const listed = (await rpc(host, 'plugin.call', {
          pluginId: EXTERNAL,
          method: 'external-agent.list',
          params: {},
          surfaceSession: session.sessionToken,
        })) as { readonly profiles: readonly unknown[] };
        expect(listed.profiles.length).toBeGreaterThan(0);
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });

  it('@ 候选作为收件人登记；停用后底部一行按显示名说话、来源不再列出', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        const bridge = {
          call: (method: string, params?: Record<string, unknown>) => rpc(host, method, params),
        };
        const rows = pluginCatalogRowsOf(await rpc(host, 'plugin.list'));
        const switches = switchesOf(await rpc(host, 'plugin.list'));
        const sources = mentionSourcesOf(rows, switches).filter((one) => one.owner === EXTERNAL);
        expect(sources).toEqual([
          {
            owner: EXTERNAL,
            id: 'local-runtimes',
            title: '本机 Agent 运行时',
            list: 'external-agent.mentions.list',
            insert: 'recipient',
          },
        ]);
        const [section] = await listMentionSections(bridge, sources, { workspaceId: 'w1' });
        expect(section?.insert).toBe('recipient');
        expect(section?.candidates.map((one) => one.id)).toEqual(
          expect.arrayContaining(['codex', 'claude']),
        );
        // 候选发出的产品种子，在同一份目录里都有插件自己声明的图标（平台凭它通用渲染）。
        const declared = rows.find((one) => one.id === EXTERNAL)?.brandIcons?.map((one) => one.id);
        const seeds = (section?.candidates ?? []).flatMap((one) =>
          one.product === undefined ? [] : [one.product],
        );
        expect(declared).toEqual(expect.arrayContaining(['codex', 'claude']));
        expect(seeds.filter((seed) => ['codex', 'claude'].includes(seed)).length).toBeGreaterThan(
          0,
        );

        const off = switchesOf(
          await rpc(host, 'plugin.set-enabled', { pluginId: EXTERNAL, enabled: false }),
        );
        const after = pluginCatalogRowsOf(await rpc(host, 'plugin.list'));
        expect(mentionSourcesOf(after, off).some((one) => one.owner === EXTERNAL)).toBe(false);
        const [dormant] = dormantMentionSourcesOf(after, off).filter(
          (one) => one.owner === EXTERNAL,
        );
        expect(dormant).toEqual({
          owner: EXTERNAL,
          title: 'Agent 运行时',
          source: '本机 Agent 运行时',
        });
        expect(dormantMentionTextOf(dormant!)).not.toContain(EXTERNAL);
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });
});
