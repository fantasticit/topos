import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { withHost } from './support.js';

const catalog: readonly PluginRuntimeCatalogEntry[] = [
  {
    manifest: {
      id: '@fixture/catalog-surface',
      version: '1.2.3',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'catalog-surface',
        title: '目录夹具',
        description: '证明宿主只投影公共插件契约。',
        defaultEnabled: true,
        dependencies: [{ id: '@fixture/base', range: '^1.0.0', required: false }],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: ['fixture.list', 'fixture.read'],
        topics: ['fixture.changed'],
        fileSources: [
          { id: 'files', title: '夹具文件', list: 'fixture.list', read: 'fixture.read' },
        ],
        mentionSources: [
          { id: 'people', title: '夹具候选', hint: '候选', list: 'fixture.list' },
          {
            id: 'items',
            title: '优先候选',
            list: 'fixture.list',
            trigger: 'slash',
            mentionKind: 'item',
            placement: 'leading',
            imageRead: 'fixture.read',
          },
        ],
        brandIcons: [{ id: 'alpha', src: 'data:image/svg+xml;base64,PHN2Zy8+' }],
        surfaces: [
          {
            id: 'fixture-workspace',
            title: '夹具工作台',
            icon: 'puzzle',
            slot: 'route',
            layout: 'workspace',
            entry: 'dist/surfaces/workspace.html',
            lifecycle: 'runtime',
          },
          {
            id: 'fixture-input-request',
            title: '夹具输入请求',
            icon: 'question',
            slot: 'input-request',
            layout: 'inline',
            entry: 'dist/surfaces/input-request.html',
            lifecycle: 'runtime',
          },
        ],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
    source: 'bundled',
    nativeCapabilities: [],
    packageRoot: '/private/catalog/packages/fixture',
    digest: 'sha256:fixture',
    state: 'active',
  },
];

describe('plugin.list', () => {
  it('从 runtime catalog 投影插件和界面声明，不暴露宿主文件路径与入口', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'plugin.list',
        });

        expect(reply).toEqual({
          jsonrpc: '2.0',
          id: 1,
          result: [
            {
              id: '@fixture/catalog-surface',
              version: '1.2.3',
              digest: 'sha256:fixture',
              source: 'bundled',
              connection: { kind: 'none' },
              state: 'active',
              capability: {
                key: 'catalog-surface',
                title: '目录夹具',
                description: '证明宿主只投影公共插件契约。',
                icon: null,
              },
              controls: ['fixture.list', 'fixture.read'],
              topics: ['fixture.changed'],
              fileSources: [
                { id: 'files', title: '夹具文件', list: 'fixture.list', read: 'fixture.read' },
              ],
              mentionSources: [
                { id: 'people', title: '夹具候选', hint: '候选', list: 'fixture.list' },
                {
                  id: 'items',
                  title: '优先候选',
                  list: 'fixture.list',
                  trigger: 'slash',
                  mentionKind: 'item',
                  placement: 'leading',
                  imageRead: 'fixture.read',
                },
              ],
              brandIcons: [{ id: 'alpha', src: 'data:image/svg+xml;base64,PHN2Zy8+' }],
              surfaces: [
                {
                  id: 'fixture-workspace',
                  title: '夹具工作台',
                  icon: 'puzzle',
                  slot: 'route',
                  layout: 'workspace',
                  lifecycle: 'runtime',
                },
                {
                  id: 'fixture-input-request',
                  title: '夹具输入请求',
                  icon: 'question',
                  slot: 'input-request',
                  layout: 'inline',
                  lifecycle: 'runtime',
                },
              ],
              dependencies: ['@fixture/base'],
              enablement: { enabled: true, selfEnabled: true, activation: 'next-run' },
            },
          ],
        });
        expect(JSON.stringify(reply)).not.toContain('packageRoot');
        expect(JSON.stringify(reply)).not.toContain('entry');
      },
      { pluginCatalog: catalog },
    );
  });

  it('未装配目录时返回空表', async () => {
    await withHost(
      async (host) => {
        const reply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 2,
          method: 'plugin.list',
        });
        expect(reply).toEqual({ jsonrpc: '2.0', id: 2, result: [] });
      },
      { pluginCatalog: [] },
    );
  });
});
