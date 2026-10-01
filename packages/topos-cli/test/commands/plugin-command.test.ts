import type { ProcessContext } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { dispatchPluginCliCommand } from '@/commands/plugin-command.js';

const plugin = { id: '@fixture/example', version: '1.0.0', generation: 1 };
const context = {
  io: { out: vi.fn(), err: vi.fn() },
  env: {},
  runtime: {} as ProcessContext,
  userId: 'user',
  workspaceId: 'workspace',
  now: () => 1,
  isProcessAlive: () => true,
};

describe('插件顶层命令分派', () => {
  it('未知命令不截获，继续交给平台参数解析器', () => {
    expect(dispatchPluginCliCommand(['unknown'], undefined, context)).toBeUndefined();
  });

  it('只把命令名之后的参数交给拥有者，并原样返回退出码', async () => {
    const registry = createPluginContributionRegistry();
    const execute = vi.fn(() => 7);
    registry.register(plugin, 'cli-command', 'example', { execute });

    await expect(
      dispatchPluginCliCommand(['example', 'one', 'two'], registry, context),
    ).resolves.toBe(7);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ argv: ['one', 'two'] }));
  });
});
