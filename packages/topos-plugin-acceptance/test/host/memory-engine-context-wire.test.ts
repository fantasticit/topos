/**
 * 记忆进引擎的一轮（S4c 验收）：真实宿主 + 真实目录里的记忆插件，点名引擎的一句在问认领之前，
 * 宿主收齐会话上下文贡献，只随选择交给引擎拥有者。拥有者是合成夹具，断言落在它收到的输入上。
 *
 * - 工作区里有相关记忆：拥有者拿到记忆插件渲染的召回正文；
 * - 没有相关记忆：不带上下文，这一句照常交出。
 */
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const ENGINE: PluginIdentity = { id: '@fixture/engine-owner', version: '0.0.1', generation: 1 };
const MODELS = 'fixture-engine.models';

const engineEntry: PluginRuntimeCatalogEntry = {
  manifest: parseToposPluginManifest(
    JSON.stringify({
      name: ENGINE.id,
      version: ENGINE.version,
      toposPlugin: {
        protocol: '1.13',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'fixture-engine-owner',
          title: 'fixture-engine-owner',
          description: 'fixture',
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
          brandIcons: [{ id: 'seed', src: 'data:image/svg+xml;base64,PHN2Zy8+' }],
          sessionInputs: [{ id: 'main' }],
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
  packageRoot: path.join('/', 'fixture', ENGINE.id),
  digest: `fixture:${ENGINE.id}`,
  state: 'active',
};

let plugins: OfficialPluginRuntimeFixture;
const seen: PluginSessionInputContext[] = [];
const start = vi.fn();

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-memory', '@topos/plugin-work']),
  );
  plugins.host.registry.register(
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
});

afterAll(async () => {
  await plugins?.dispose();
});

function withHost(run: (host: ToposHost) => Promise<void>): Promise<void> {
  return platformWithHost(run, {
    pluginCatalog: [...plugins.host.catalog, engineEntry],
    pluginContributions: plugins.host.registry,
    onPluginNotice: () => undefined,
  });
}

function memoryOwner(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('memory.create'),
  );
  if (owner === undefined) {
    throw new Error('记忆插件未进入真实插件目录。');
  }
  return owner.manifest.id;
}

async function submitEngine(host: ToposHost, text: string) {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: text,
    method: 'session.submit',
    params: {
      sessionId: 's1',
      text,
      modelSelection: { kind: 'engine', owner: ENGINE.id, engineId: 'engine-a', ref: 'row-1' },
      permission: 'ask-outside',
    },
  });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
}

describe('记忆随点名引擎的一句交给拥有者', () => {
  it('有相关记忆：拥有者拿到召回正文；没有相关记忆：不带，照常交出', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'create',
        method: 'plugin.call',
        params: {
          pluginId: memoryOwner(),
          method: 'memory.create',
          params: { scope: 'workspace', text: '发布窗口固定在周四晚上' },
        },
      });

      await submitEngine(host, '发布窗口是哪天');
      const fragments = seen.at(-1)?.input.context ?? [];
      expect(fragments).toHaveLength(1);
      expect(fragments[0]?.text).toContain('发布窗口固定在周四晚上');

      await submitEngine(host, 'zzqx');
      expect(seen.at(-1)?.input).not.toHaveProperty('context');
      expect(start).toHaveBeenCalledTimes(2);
    });
  });
});
