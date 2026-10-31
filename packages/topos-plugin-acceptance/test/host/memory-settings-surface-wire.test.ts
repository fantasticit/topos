/**
 * 设置弹窗「记忆」那一格要真的从 owner 那里来（C2-7 的 Wire，design §23.13 方案 A）。
 *
 * App 侧已不再认识记忆：那一格只能由真实目录里 `@topos/plugin-memory` 声明的
 * `memory-settings` 界面生成。这里串起整条链——Host 目录行带 pane 放置、App 的同一份推导
 * 恰好得到一格且落在「模型与能力」组、界面会话打得开且交付得出页面、带界面会话的
 * `plugin.call` 落到 owner；owner 撤销后同一份推导归零，那一格整格撤下。
 * 任何一环没接上（清单漏声明、产物没构建、会话不认、推导不认 pane），都会红在这里。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pluginCatalogRowsOf, pluginSettingsPanesOf } from '@topos/app/plugin-catalog';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { servePluginSurface } from '@/plugin-surface.js';

import { MEMORY_ORGANIZER_MODEL_SLOT } from '@topos/plugin-memory';
import { assignModel, provisionModel, openWorkspace, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const SURFACE_ID = 'memory-settings';
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-memory', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

async function rpc(
  host: ToposHost,
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: method, method, params });
  if (!('result' in reply)) {
    throw new Error(`${method} 失败：${JSON.stringify(reply)}`);
  }
  return reply.result;
}

async function catalogRows(host: ToposHost) {
  return pluginCatalogRowsOf(await rpc(host, 'plugin.list'));
}

function responseProbe() {
  const probe: { status?: number } = {};
  return {
    probe,
    response: {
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

describe('记忆设置界面经通用插件边界接线', () => {
  it('目录 → 设置一格 → 界面会话 → owner control，撤销后整格撤下', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);

        const rows = await catalogRows(host);
        const owner = rows.find((row) => row.surfaces.some((one) => one.id === SURFACE_ID));
        if (owner === undefined) {
          throw new Error('记忆设置界面没有进入 Host 目录。');
        }
        // 声明了界面却没在激活时注册 surface 贡献，owner 会降级（degraded）而那一格照样出现。
        expect(owner.state).toBe('active');
        expect(owner.surfaces.find((one) => one.id === SURFACE_ID)).toMatchObject({
          slot: 'settings',
          lifecycle: 'runtime',
          settingsPlacement: 'pane',
          settingsGroup: 'model',
        });
        expect(pluginSettingsPanesOf(rows).map(({ key, group }) => ({ key, group }))).toEqual([
          { key: `plugin:${owner.id}:${SURFACE_ID}`, group: 'model' },
        ]);

        const session = (await rpc(host, 'plugin.surface.open', {
          pluginId: owner.id,
          surfaceId: SURFACE_ID,
        })) as { readonly path: string; readonly sessionToken: string };
        const page = responseProbe();
        expect(
          await servePluginSurface(
            host,
            { method: 'GET' },
            page.response,
            new URL(session.path, 'http://127.0.0.1'),
          ),
        ).toBe(true);
        expect(page.probe.status).toBe(200);

        const surfaceCall = (method: string, params: Record<string, unknown>) =>
          rpc(host, 'plugin.call', {
            pluginId: owner.id,
            method,
            params,
            surfaceSession: session.sessionToken,
          });
        const created = (await surfaceCall('memory.create', {
          scope: 'workspace',
          recall: 'relevant',
          text: '构建使用 pnpm',
          tags: ['构建'],
          workspaceId: 'w1',
        })) as { readonly id: string; readonly revision: number };
        expect(created).toMatchObject({ scope: 'workspace', source: 'user', revision: 1 });

        const listed = (await surfaceCall('memory.list', {
          scope: 'workspace',
          workspaceId: 'w1',
          includeProblems: true,
        })) as { readonly records: readonly { readonly id: string }[] };
        expect(listed.records.map((record) => record.id)).toEqual([created.id]);

        await surfaceCall('memory.remove', {
          id: created.id,
          expectedRevision: created.revision,
          scope: 'workspace',
          workspaceId: 'w1',
        });
        expect(
          await surfaceCall('memory.list', {
            scope: 'workspace',
            workspaceId: 'w1',
            includeProblems: true,
          }),
        ).toMatchObject({ records: [], problems: [] });
        expect(
          await surfaceCall('memory.proposals.list', { workspaceId: 'w1', status: 'pending' }),
        ).toEqual({ proposals: [], problems: [] });
        await provisionModel(host);
        await assignModel(host, MEMORY_ORGANIZER_MODEL_SLOT.key, 'p1');
        expect(await surfaceCall('memory.settings.update', { proposalFormation: true })).toEqual({
          proposalFormation: true,
          proposalFormationBlockedReason: null,
        });

        await plugins.host.revoke();
        expect(pluginSettingsPanesOf(await catalogRows(host))).toEqual([]);
      },
      {
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
        pluginActivationControl: plugins.host,
      },
    );
  });
});
