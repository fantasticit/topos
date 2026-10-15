import { describe, expect, it, vi } from 'vitest';

import type { AgentConfig } from '@topos/core';
import type { PluginRunAttachmentContext } from '@topos/plugin-node-api';

import { activatePluginRunContributions, createPluginContributionRegistry } from '@/index.js';

const OWNER = { id: '@fixture/run', version: '1.0.0', generation: 1 } as const;
const OTHER = { id: '@fixture/other', version: '1.0.0', generation: 1 } as const;
const CONTEXT = {
  process: {},
  session: {},
  run: {},
  config: {},
} as unknown as PluginRunAttachmentContext;

describe('运行附件的插件代际回收', () => {
  it('attach 未返回时 drain 会等待资源出生并完整收场', async () => {
    const registry = createPluginContributionRegistry();
    let releaseAttach!: () => void;
    const attachHeld = new Promise<void>((resolve) => {
      releaseAttach = resolve;
    });
    let attachEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      attachEntered = resolve;
    });
    const close = vi.fn(async () => undefined);
    registry.beginActivation(OWNER);
    registry.register(OWNER, 'run', 'fixture', {
      attach: async () => {
        attachEntered();
        await attachHeld;
        return { config: {}, close };
      },
    });
    await registry.completeActivation(OWNER);
    const activation = activatePluginRunContributions(registry, CONTEXT);
    await entered;
    let drainSettled = false;
    const draining = registry.drain(OWNER).then((result) => {
      drainSettled = true;
      return result;
    });

    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(drainSettled).toBe(false);
    releaseAttach();

    await expect(activation).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('owner drain 在运行结束前关闭附件，最终 close 不重复释放', async () => {
    const registry = createPluginContributionRegistry();
    const close = vi.fn(async () => undefined);
    registry.beginActivation(OWNER);
    registry.register(OWNER, 'run', 'fixture', {
      attach: async () => ({ config: {}, close }),
    });
    await registry.completeActivation(OWNER);
    const active = await activatePluginRunContributions(registry, CONTEXT);
    await active.ready({ tools: [] }, CONTEXT.config as AgentConfig);

    const drained = await registry.drain(OWNER);

    expect(drained.state).toBe('disabled');
    expect(close).toHaveBeenCalledTimes(1);
    await active.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('drain 会等待附件 close 完成，不会火并忘式地提前返回', async () => {
    const registry = createPluginContributionRegistry();
    let releaseClose!: () => void;
    const closeHeld = new Promise<void>((resolve) => {
      releaseClose = resolve;
    });
    let closeEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      closeEntered = resolve;
    });
    registry.beginActivation(OWNER);
    registry.register(OWNER, 'run', 'fixture', {
      attach: async () => ({
        config: {},
        async close() {
          closeEntered();
          await closeHeld;
        },
      }),
    });
    await registry.completeActivation(OWNER);
    const active = await activatePluginRunContributions(registry, CONTEXT);
    let drainSettled = false;
    const draining = registry.drain(OWNER).then((result) => {
      drainSettled = true;
      return result;
    });

    await entered;
    expect(drainSettled).toBe(false);
    releaseClose();

    await expect(draining).resolves.toMatchObject({ state: 'disabled' });
    await active.close();
  });

  it('drain 只回收命中 owner 的附件，不会提前关闭整轮', async () => {
    const registry = createPluginContributionRegistry();
    const closeOwner = vi.fn(async () => undefined);
    const closeOther = vi.fn(async () => undefined);
    for (const [plugin, id, close] of [
      [OWNER, 'owner', closeOwner],
      [OTHER, 'other', closeOther],
    ] as const) {
      registry.beginActivation(plugin);
      registry.register(plugin, 'run', id, {
        attach: async () => ({ config: {}, close }),
      });
      await registry.completeActivation(plugin);
    }
    const active = await activatePluginRunContributions(registry, CONTEXT);

    await registry.drain(OWNER);

    expect(closeOwner).toHaveBeenCalledTimes(1);
    expect(closeOther).not.toHaveBeenCalled();
    await active.close();
    expect(closeOwner).toHaveBeenCalledTimes(1);
    expect(closeOther).toHaveBeenCalledTimes(1);
  });

  it('附件 close 失败会让 drain 标记泄漏，最终 close 不重试物理释放', async () => {
    const registry = createPluginContributionRegistry();
    const close = vi.fn(async () => {
      throw new Error('ATTACHMENT_CLOSE_FAILED');
    });
    registry.beginActivation(OWNER);
    registry.register(OWNER, 'run', 'fixture', {
      attach: async () => ({ config: {}, close }),
    });
    await registry.completeActivation(OWNER);
    const active = await activatePluginRunContributions(registry, CONTEXT);
    await active.ready({ tools: [] }, CONTEXT.config as AgentConfig);

    const drained = await registry.drain(OWNER);

    expect(drained).toMatchObject({ state: 'disabled-with-leaks' });
    expect(drained.errors).toEqual([
      expect.objectContaining({ message: 'ATTACHMENT_CLOSE_FAILED' }),
    ]);
    await expect(active.close()).rejects.toMatchObject({
      errors: [expect.objectContaining({ message: 'ATTACHMENT_CLOSE_FAILED' })],
    });
    expect(close).toHaveBeenCalledTimes(1);
  });
});
