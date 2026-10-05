import { promptContribution } from '@topos/plugin-node-api';
import { pluginPromptFlag } from '@topos/core';
import { describe, expect, it } from 'vitest';

import {
  PluginPromptFlagDeclarationError,
  createPluginContributionRegistry,
  materializePluginPromptFlags,
} from '@/index.js';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };

describe('插件提示词动态标志声明', () => {
  it('只声明标志名称并将初始值设为 false', () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      first,
      'prompt',
      'leader',
      promptContribution({
        dir: '/fixture/prompts',
        flagNames: ['teamLeader', 'teamAdmin', 'plugin.fixture'],
      }),
    );

    expect(materializePluginPromptFlags(registry)).toEqual({
      teamAdmin: false,
      teamLeader: false,
      'plugin.fixture': false,
    });
  });

  it.each([
    { flagNames: 'teamLeader' },
    { flagNames: null },
    { flagNames: {} },
    { flagNames: [1] },
    { flagNames: [''] },
    { flagNames: ['team-leader'] },
    { flagNames: ['!teamLeader'] },
    { flagNames: ['teamLeader', 'teamLeader'] },
  ])('拒绝非法动态标志声明 %#', (value) => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'leader', { dir: '/fixture/prompts', ...value });

    expect(() => materializePluginPromptFlags(registry)).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_DECLARATION_INVALID' }),
    );
  });

  it('可用 owner 快照之外的非法声明与冲突不污染当前投影', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'leader', {
      dir: '/fixture/first',
      flagNames: ['teamLeader'],
    });
    registry.register(second, 'prompt', 'conflict', {
      dir: '/fixture/second',
      flagNames: ['teamLeader'],
    });
    registry.register(second, 'prompt', 'invalid', {
      dir: '/fixture/second',
      flagNames: null,
    });

    expect(materializePluginPromptFlags(registry, new Set([first.id]))).toEqual({
      teamLeader: false,
    });
  });

  it.each(['teamLeader', null])(
    'promptContribution 不得在注册前吞掉非法 flagNames：%s',
    (flagNames) => {
      const registry = createPluginContributionRegistry();
      registry.register(
        first,
        'prompt',
        'leader',
        promptContribution({ dir: '/fixture/prompts', flagNames } as never),
      );

      expect(() => materializePluginPromptFlags(registry)).toThrowError(
        expect.objectContaining({ code: 'PLUGIN_PROMPT_FLAG_DECLARATION_INVALID' }),
      );
    },
  );

  it('同一 owner 的多个提示词贡献可以复用同一个动态标志', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'leader', {
      dir: '/fixture/prompts',
      flagNames: ['teamLeader'],
    });
    registry.register(first, 'prompt', 'admin', {
      dir: '/fixture/prompts',
      flagNames: ['teamLeader'],
    });

    expect(materializePluginPromptFlags(registry)).toEqual({ teamLeader: false });
  });

  it('两个 owner 声明同名动态标志时 fail closed', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'leader', {
      dir: '/fixture/first',
      flagNames: ['teamLeader'],
    });
    registry.register(second, 'prompt', 'leader', {
      dir: '/fixture/second',
      flagNames: ['teamLeader'],
    });

    expect(() => materializePluginPromptFlags(registry)).toThrowError(
      expect.objectContaining({
        code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
        flagName: 'teamLeader',
      }) satisfies Partial<PluginPromptFlagDeclarationError>,
    );
  });

  it.each([
    { owner: first, flagName: pluginPromptFlag(first.id) },
    { owner: first, flagName: pluginPromptFlag(second.id), includeSecond: true },
  ])('动态标志不得占用任何 owner 的合成标志 %#', ({ owner, flagName, includeSecond }) => {
    const registry = createPluginContributionRegistry();
    registry.register(owner, 'prompt', 'dynamic', {
      dir: '/fixture/dynamic',
      flagNames: [flagName],
    });
    if (includeSecond === true) {
      registry.register(second, 'prompt', 'static', { dir: '/fixture/static' });
    }

    expect(() => materializePluginPromptFlags(registry)).toThrowError(
      expect.objectContaining({
        code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
        flagName,
      }),
    );
  });
});
