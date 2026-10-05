import { describe, expect, it } from 'vitest';

import { pluginPromptFlag } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { catalogPluginPromptsOf } from '@/commands/catalog-plugin-contributions.js';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };

describe('命令行提示词目录', () => {
  it('只按通用 catalog 贡献投影目录与标志，不需要认识插件包名', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'first', {
      dir: '/plugins/first/prompts',
      flagNames: ['dynamicFlag'],
    });
    registry.register(second, 'prompt', 'second', { dir: '/plugins/second/prompts' });

    expect(catalogPluginPromptsOf(registry)).toEqual({
      dirs: [
        {
          dir: '/plugins/first/prompts',
          origin: { kind: 'plugin', plugin: '@fixture/first' },
        },
        {
          dir: '/plugins/second/prompts',
          origin: { kind: 'plugin', plugin: '@fixture/second' },
        },
      ],
      flags: {
        [pluginPromptFlag(first.id)]: true,
        [pluginPromptFlag(second.id)]: true,
        dynamicFlag: false,
      },
      owners: new Map([
        [pluginPromptFlag(first.id), first.id],
        [pluginPromptFlag(second.id), second.id],
        ['dynamicFlag', first.id],
      ]),
    });
  });

  it('目录保持可发现，但运行快照中停用的 owner 标志为假', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'first', {
      dir: '/plugins/first/prompts',
      flagNames: ['dynamicFlag'],
    });

    expect(catalogPluginPromptsOf(registry, new Set())).toEqual({
      dirs: [
        {
          dir: '/plugins/first/prompts',
          origin: { kind: 'plugin', plugin: '@fixture/first' },
        },
      ],
      flags: { [pluginPromptFlag(first.id)]: false, dynamicFlag: false },
      owners: new Map([
        [pluginPromptFlag(first.id), first.id],
        ['dynamicFlag', first.id],
      ]),
    });
  });
});
