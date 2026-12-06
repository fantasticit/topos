/**
 * 点名执行引擎的一句：宿主在问认领之前收齐已启用插件的会话上下文贡献，只随选择交给引擎拥有者。
 *
 * - 贡献者交回片段：拥有者拿到正文与来源标签原样，贡献者拿到的是这条会话与这一句；
 * - 贡献者抛错：这一句照常交出、不带它那一份，诊断只记插件身份与原因；
 * - 贡献者所在插件已停用：不被问。
 *
 * 夹具中性：合成引擎插件、合成贡献者；断言落在拥有者收到的输入与贡献者被问的次数上，不断言文案。
 */
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionContextContribution,
  sessionInputContribution,
  type PluginIdentity,
  type PluginSessionContextRequest,
  type PluginSessionInputContext,
} from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { saveTaskPreferences, taskPreferenceText } from '@/task-preferences.js';

import { provisionModel, withHost } from './support.js';

const ENGINE: PluginIdentity = { id: '@fixture/engine-a', version: '0.0.1', generation: 1 };
const SOURCE: PluginIdentity = { id: '@fixture/context-a', version: '1.0.0', generation: 1 };
const MODELS = 'fixture-a.engines.models';

function entryOf(id: string, version: string, declares: Record<string, unknown>) {
  const entry: PluginRuntimeCatalogEntry = {
    manifest: parseToposPluginManifest(
      JSON.stringify({
        name: id,
        version,
        toposPlugin: {
          protocol: '1.15',
          runtime: { entry: 'dist/plugin.js' },
          capability: {
            key: id.replaceAll(/[^a-z0-9-]/gu, '-').replace(/^-+/u, ''),
            title: id,
            description: 'fixture',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
            ...declares,
          },
        },
      }),
    ),
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: path.join('/', 'fixture', id),
    digest: `fixture:${id}`,
    state: 'active',
  };
  return entry;
}

const CATALOG = [
  entryOf(ENGINE.id, ENGINE.version, {
    controls: [MODELS],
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
  }),
  entryOf(SOURCE.id, SOURCE.version, { sessionContexts: [{ id: 'main' }] }),
];

function fixture(
  contribute: (request: PluginSessionContextRequest) => unknown = () => ({
    label: '示例来源',
    text: '示例上下文正文',
  }),
) {
  const registry = createPluginContributionRegistry();
  const seen: PluginSessionInputContext[] = [];
  const asked: PluginSessionContextRequest[] = [];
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
    SOURCE,
    'session-context',
    'main',
    sessionContextContribution({
      contribute: (request) => {
        asked.push(request);
        return contribute(request) as ReturnType<
          Parameters<typeof sessionContextContribution>[0]['contribute']
        >;
      },
    }),
  );
  return { registry, seen, asked, start };
}

async function prepared(host: ToposHost) {
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  await provisionModel(host);
  await host.createSession('s1', 'w1');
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

describe('点名引擎的一句带上插件贡献的上下文', () => {
  it('贡献者交回片段：拥有者拿到正文与来源标签原样，贡献者拿到这条会话与这一句', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        await submitEngine(host);
        expect(f.seen[0]?.input.context).toEqual([{ label: '示例来源', text: '示例上下文正文' }]);
        expect(f.asked).toHaveLength(1);
        expect(f.asked[0]).toMatchObject({ sessionId: 's1', text: '交给引擎' });
        expect(f.asked[0]?.workspace.workspaceId).toBe('w1');
        expect(f.start).toHaveBeenCalledTimes(1);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG, onPluginNotice: () => undefined },
    );
  });

  it('贡献者抛错：这一句照常交出、不带上下文，诊断记下插件身份', async () => {
    const f = fixture(() => {
      throw new Error('fixture failure with private text');
    });
    const notices: string[] = [];
    await withHost(
      async (host) => {
        await prepared(host);
        await submitEngine(host);
        expect(f.seen[0]?.input).not.toHaveProperty('context');
        expect(f.start).toHaveBeenCalledTimes(1);
        expect(notices).toHaveLength(1);
        expect(notices[0]).toContain(SOURCE.id);
        expect(notices[0]).not.toContain('private text');
      },
      {
        pluginContributions: f.registry,
        pluginCatalog: CATALOG,
        onPluginNotice: (line: string) => notices.push(line),
      },
    );
  });

  it('贡献者所在插件已停用：不被问，拥有者不带上下文', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        await writeDisabledCapabilities(host.process.docs, new Set(['fixture-context-a']));
        await submitEngine(host);
        expect(f.asked).toEqual([]);
        expect(f.seen[0]?.input).not.toHaveProperty('context');
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG, onPluginNotice: () => undefined },
    );
  });
});

describe('点名引擎的一句带上个性化默认偏好（X3）', () => {
  it('设了默认指令与回答语言：偏好正文排在插件贡献之前，与主模型注入的同一份文字', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        const saved = await saveTaskPreferences(host, 0, {
          defaultInstructions: '示例默认指令',
          answerLanguage: 'zh-CN',
        });
        await submitEngine(host);
        const texts = f.seen[0]?.input.context?.map((fragment) => fragment.text);
        expect(texts).toEqual([taskPreferenceText(saved), '示例上下文正文']);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG, onPluginNotice: () => undefined },
    );
  });

  it('没有任何上下文贡献者时偏好照样送到', async () => {
    const f = fixture();
    await withHost(
      async (host) => {
        await prepared(host);
        await writeDisabledCapabilities(host.process.docs, new Set(['fixture-context-a']));
        const saved = await saveTaskPreferences(host, 0, { answerLanguage: 'en' });
        await submitEngine(host);
        expect(f.seen[0]?.input.context?.map((fragment) => fragment.text)).toEqual([
          taskPreferenceText(saved),
        ]);
      },
      { pluginContributions: f.registry, pluginCatalog: CATALOG, onPluginNotice: () => undefined },
    );
  });
});
