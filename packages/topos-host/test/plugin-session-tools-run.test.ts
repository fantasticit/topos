/**
 * **运行附件在运行期装配的工具（名字随运行而定）经会话工具访问交给认领者。**
 *
 * 夹具是一个中性示例插件「己」：它的运行附件在运行期加一件工具。清单写了
 * `runToolSessionAccess` 才对认领者可见、可调；没写就与不存在的工具同一种结局，且不执行。
 * 另一个示例插件「庚」也加一件运行期工具，但没有声明——己的声明不让它跟着开放。
 */
import { describe, expect, it } from 'vitest';

import type { AgentConfig, Tool, ToolResult } from '@topos/core';
import { runContribution, type PluginIdentity } from '@topos/plugin-node-api';

import {
  ACCESS,
  SESSION,
  callOptions,
  claimed,
  toolAccessFixture,
  type ToolAccessFixture,
} from '@test/plugin-session-tools-support.js';
import { withHost } from '@test/support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from '@test/synthetic-plugin.js';

const DYNAMIC: PluginIdentity = { id: '@fixture/dynamic-f', version: '0.0.1', generation: 1 };
const SILENT: PluginIdentity = { id: '@fixture/dynamic-g', version: '0.0.1', generation: 1 };
const DYNAMIC_TOOL = 'runtime_f_lookup';
const SILENT_TOOL = 'runtime_g_lookup';

function runTool(name: string, executed: unknown[]): Tool {
  return {
    name,
    description: `示例运行期工具 ${name}`,
    inputSchema: { type: 'object', properties: { q: { type: 'string' } } },
    security: { effect: 'read' },
    execute: async (input): Promise<ToolResult> => {
      executed.push([name, input]);
      return { ok: true, output: '完成' };
    },
  };
}

/** 给夹具补两个只贡献运行附件的插件；`declared` 决定己的清单是否声明开放。 */
async function withRunTools(fixture: ToolAccessFixture, declared: boolean) {
  const executed: unknown[] = [];
  const manifests = [];
  for (const [plugin, tool, open] of [
    [DYNAMIC, DYNAMIC_TOOL, declared],
    [SILENT, SILENT_TOOL, false],
  ] as const) {
    const manifest = syntheticPluginManifest({
      id: plugin.id,
      key: plugin.id.split('/')[1]!,
      protocol: '1.19',
      declares: { runs: [{ id: 'main' }], ...(open ? { runToolSessionAccess: true } : {}) },
    });
    manifests.push(manifest);
    fixture.registry.beginActivation(plugin, manifest);
    fixture.registry.register(
      plugin,
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config: {
            ...config,
            toolExtensions: [...(config.toolExtensions ?? []), () => [runTool(tool, executed)]],
          } satisfies Partial<AgentConfig>,
          close: () => undefined,
        }),
      }),
    );
    await fixture.registry.completeActivation(plugin);
  }
  return {
    executed,
    options: {
      pluginContributions: fixture.registry,
      pluginCatalog: [...fixture.catalog, ...syntheticPluginCatalog(manifests)],
    },
  };
}

describe('运行期工具：所有者清单声明了开放才对认领者可见', () => {
  it('声明了：清单里有，调用执行一次并交回结果；未声明的别家运行期工具仍不可见', async () => {
    const fixture = await toolAccessFixture({ provider: false });
    const { executed, options } = await withRunTools(fixture, true);
    await withHost(async (host) => {
      const access = (await claimed(host, fixture)).tools(SESSION, ACCESS);

      const listed = await access.list();
      const outcome = await access.call(DYNAMIC_TOOL, { q: '示例' }, callOptions('native-1'));
      const silent = await access.call(SILENT_TOOL, { q: '示例' }, callOptions('native-2'));

      expect(listed.map((tool) => tool.name)).toEqual([DYNAMIC_TOOL]);
      expect(outcome.status).toBe('ok');
      expect(silent.status).toBe('error');
      expect(executed).toEqual([[DYNAMIC_TOOL, { q: '示例' }]]);
    }, options);
  });

  it('没声明：清单里没有，调用与不存在的工具同一种结局，且不执行', async () => {
    const fixture = await toolAccessFixture({ provider: false });
    const { executed, options } = await withRunTools(fixture, false);
    await withHost(async (host) => {
      const access = (await claimed(host, fixture)).tools(SESSION, ACCESS);

      const listed = await access.list();
      const closed = await access.call(DYNAMIC_TOOL, { q: '示例' }, callOptions('native-1'));
      const absent = await access.call('runtime_absent', {}, callOptions('native-2'));

      expect(listed).toEqual([]);
      expect({ status: closed.status, code: closed.result.code }).toEqual({
        status: absent.status,
        code: absent.result.code,
      });
      expect(executed).toEqual([]);
    }, options);
  });
});
