/**
 * 运行附件在运行期装配的工具记在附件所属插件名下：只认附件自己新加的工具扩展产出的工具对象，
 * 不改写工具对象（插件按对象身份记账的表照常可用），附件之前就在配置里的扩展不归它。
 */
import { describe, expect, it } from 'vitest';

import type { AgentConfig, Tool, ToolExtension } from '@topos/core';
import { runContribution, type PluginIdentity } from '@topos/plugin-node-api';

import { activatePluginRunContributions, createPluginContributionRegistry } from '@/index.js';

const ONE: PluginIdentity = { id: '@fixture/one', version: '1.0.0', generation: 1 };
const TWO: PluginIdentity = { id: '@fixture/two', version: '1.0.0', generation: 1 };

function toolNamed(name: string): Tool {
  return {
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ ok: true, output: '' }),
  };
}

const CONTEXT = {
  run: {} as never,
  environment: {},
  input: async () => ({ outcome: 'unavailable' as const }),
  events: () => undefined,
};

function extensionContext(): Parameters<ToolExtension>[0] {
  return {} as Parameters<ToolExtension>[0];
}

describe('运行期工具的归属', () => {
  it('附件新加的扩展产出的工具记在附件所属插件名下，对象原样交出', async () => {
    const dynamic = toolNamed('dynamic_one');
    const second = toolNamed('dynamic_two');
    const preexisting = toolNamed('preexisting');
    const registry = createPluginContributionRegistry();
    for (const [plugin, tool] of [
      [ONE, dynamic],
      [TWO, second],
    ] as const) {
      registry.register(
        plugin,
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          attach: async ({ config }) => ({
            config: {
              ...config,
              toolExtensions: [...(config.toolExtensions ?? []), () => [tool]],
            } satisfies Partial<AgentConfig>,
            close: () => undefined,
          }),
        }),
      );
    }

    const active = await activatePluginRunContributions(registry, {
      ...CONTEXT,
      config: { toolExtensions: [() => [preexisting]] },
    });
    const produced = (active.config.toolExtensions ?? []).flatMap((extension) =>
      extension(extensionContext()),
    );

    expect(produced).toEqual([preexisting, dynamic, second]);
    expect(produced[1]).toBe(dynamic);
    expect(active.runToolOwnerOf(dynamic)).toBe(ONE.id);
    expect(active.runToolOwnerOf(second)).toBe(TWO.id);
    expect(active.runToolOwnerOf(preexisting)).toBeUndefined();
    expect(active.runToolOwnerOf(toolNamed('dynamic_one'))).toBeUndefined();
  });
});
