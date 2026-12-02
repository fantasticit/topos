/**
 * 点名执行引擎的一句：宿主按与主模型同一套召唤解析取这条会话的人格，只随选择交给引擎拥有者。
 *
 * - 会话召唤了带人格的条目：拥有者拿到名字与正文原样；
 * - 会话没有召唤：不带；
 * - 召唤解析不动（条目已不在目录里）：当场拒，拥有者不被问、不启动。
 *
 * 夹具中性：合成引擎插件、合成召唤目录；断言落在拥有者收到的输入上，不断言文案。
 */
import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionInputContribution,
  summonProviderContribution,
  type PluginIdentity,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { writeSessionSummon } from '@/session-summon.js';

import { summonProviderFixtureEntry } from './capability-fixture.js';
import { provisionModel, withHost } from './support.js';

const ENGINE: PluginIdentity = { id: '@fixture/engine-a', version: '0.0.1', generation: 1 };
const ROSTER: PluginIdentity = { id: '@fixture/roster', version: '1.0.0', generation: 1 };
const MODELS = 'fixture-a.engines.models';

const engineEntry: PluginRuntimeCatalogEntry = {
  manifest: parseToposPluginManifest(
    JSON.stringify({
      name: ENGINE.id,
      version: ENGINE.version,
      toposPlugin: {
        protocol: '1.13',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'engine-a',
          title: 'engine-a',
          description: 'engine-a fixture',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [MODELS],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          lifecycles: [],
          brandIcons: [{ id: 'seed', src: 'data:image/svg+xml;base64,PHN2Zy8+' }],
          sessionEngines: [
            {
              id: 'engine-a',
              title: '示例引擎',
              brandIcon: 'seed',
              models: MODELS,
              permissionLevels: ['ask-outside'],
            },
          ],
        },
      },
    }),
  ),
  source: 'bundled',
  nativeCapabilities: [],
  packageRoot: `/fixture/${ENGINE.id}`,
  digest: `fixture:${ENGINE.id}`,
  state: 'active',
};

const PERSONA = {
  source: '/fixture/reviewer.md',
  name: '示例人格',
  description: '示例描述',
  tools: [],
  body: '示例人格正文',
};

function fixture() {
  const registry = createPluginContributionRegistry();
  const seen: PluginSessionInputContext[] = [];
  const start = vi.fn();
  registry.register(
    ENGINE,
    'session-input',
    'main',
    sessionInputContribution({
      async claim(context) {
        seen.push(context);
        return { kind: 'claimed', start };
      },
    }),
  );
  registry.register(
    ROSTER,
    'summon-provider',
    'main',
    summonProviderContribution({
      list: () => [{ id: 'reviewer', shape: 'agent', lead: 'reviewer' }],
      resolve: (_context, id) => (id === 'reviewer' ? { persona: PERSONA } : undefined),
    }),
  );
  return { registry, seen, start };
}

const CATALOG = [engineEntry, summonProviderFixtureEntry(ROSTER.id)];

async function prepared(host: ToposHost, summoned?: string) {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
  if (summoned !== undefined) {
    await writeSessionSummon(await host.workspaceOf('w1'), 's1', {
      provider: ROSTER.id,
      id: summoned,
    });
  }
}

async function submitEngine(host: ToposHost) {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'session.submit',
    params: {
      sessionId: 's1',
      text: '交给引擎',
      modelSelection: { kind: 'engine', owner: ENGINE.id, engineId: 'engine-a', ref: 'row-1' },
      permission: 'ask-outside',
    },
  });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
}

describe('点名引擎的一句带上会话召唤的人格', () => {
  it('召唤了带人格的条目：拥有者拿到名字与正文原样', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host, 'reviewer');
        await submitEngine(host);
        expect(f.seen[0]?.input.persona).toEqual({
          name: '示例人格',
          instructions: '示例人格正文',
        });
        expect(f.start).toHaveBeenCalledTimes(1);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('没有召唤：不带人格', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        await submitEngine(host);
        expect(f.seen[0]?.input).not.toHaveProperty('persona');
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });

  it('召唤解析不动：当场拒，拥有者不被问、不启动', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host, 'missing');
        await expect(submitEngine(host)).rejects.toMatchObject({ code: 'SUMMON_NOT_FOUND' });
        expect(f.seen).toEqual([]);
        expect(f.start).not.toHaveBeenCalled();
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG },
    );
  });
});
