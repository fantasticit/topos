import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
} from '@topos/core';
import { describe, expect, it, vi } from 'vitest';
import { AUTOMATION_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import type { AutomationEnvelope } from '@/node/outcome';

describe('定时任务的 process 生命周期由正式定义安装和释放', () => {
  it('缺必要Adapter拒绝安装，完整Adapter推进调度且释放计时器和订阅', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-lifecycle-'));
    const process = createProcessContext({ home });
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, AUTOMATION_BUILTIN_PLUGIN);
    const contribution = registrar.processLifecycles[0]!.contribution;
    try {
      for (const host of [
        undefined,
        { userId: 'local' },
        { userId: 'local', agentHost: {} },
        { userId: 'local', agentHost: {}, subscribe: () => undefined },
      ]) {
        expect(() => contribution.install({ process, adapters: { host } })).toThrow();
      }
      let tick = (): void => undefined;
      const stop = vi.fn();
      const unsubscribe = vi.fn();
      const progress = vi.fn();
      const enabled = vi.fn(() => false);
      const release = await contribution.install({
        process,
        adapters: {
          host: {
            userId: 'local',
            now: () => 1_700_000_000_000,
            agentHost: { createSession: async () => undefined, submit: async () => undefined },
            subscribe: (_listener: (event: AutomationEnvelope) => void) => unsubscribe,
            processLock: { ok: true, release: async () => undefined },
            schedule(fn: () => void, interval: number) {
              expect(interval).toBe(123);
              tick = fn;
              return stop;
            },
            tickIntervalMs: 123,
            enabled,
            markBackgroundProgress: progress,
            onError: vi.fn(),
          },
        },
      });
      if (typeof release !== 'function') {
        throw new Error('生命周期未提供释放句柄。');
      }
      tick();
      await vi.waitFor(() => expect(enabled).toHaveBeenCalledWith('automation'));
      await release();
      expect(stop).toHaveBeenCalledTimes(1);
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(progress).toHaveBeenCalled();
    } finally {
      registrar.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
  it('可选配置缺省仍可启停，不留活动计时器', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-default-'));
    const process = createProcessContext({ home });
    const registrar = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registrar, AUTOMATION_BUILTIN_PLUGIN);
    try {
      const release = await registrar.processLifecycles[0]!.contribution.install({
        process,
        adapters: {
          host: {
            userId: 'local',
            agentHost: { createSession: async () => undefined, submit: async () => undefined },
            subscribe: () => () => undefined,
            processLock: { ok: true, release: async () => undefined },
          },
        },
      });
      if (typeof release !== 'function') {
        throw new Error('生命周期未提供释放句柄。');
      }
      await release();
    } finally {
      registrar.dispose();
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
