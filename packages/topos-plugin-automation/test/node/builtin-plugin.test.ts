import { createKernelPluginRegistry } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { AUTOMATION_BUILTIN_PLUGIN } from '@/node/builtin-plugin';

describe('automation 内置插件纵向定义', () => {
  it.each(['running', 'stopped', 'unhealthy', 'unavailable'] as const)(
    '%s 的状态摘要与运行详情分别提供给诊断页',
    async (state) => {
      const registry = createKernelPluginRegistry();
      await AUTOMATION_BUILTIN_PLUGIN.activate(
        registry.forPlugin(AUTOMATION_BUILTIN_PLUGIN.manifest.id),
      );
      const diagnostic = registry.diagnostics[0]!.contribution;
      const report = (await diagnostic.collect!({
        adapters: {
          host:
            state === 'unavailable'
              ? {}
              : {
                  daemonHealth: () => ({
                    state,
                    reason: { running: 'healthy', stopped: 'exited', unhealthy: 'schedule-stale' }[
                      state
                    ],
                    supervision: 'on-demand',
                  }),
                },
        },
      } as never)) as { detail: string; presentation?: { summary: string; detail?: string } };
      expect(report.presentation?.detail).toBe(report.detail);
      expect(report.presentation?.summary).not.toBe(report.detail);
      registry.dispose();
    },
  );
  it('一次 activate 申报完整的运行时、控制、生命周期与诊断贡献', async () => {
    const registrar = createKernelPluginRegistry();

    await AUTOMATION_BUILTIN_PLUGIN.activate(
      registrar.forPlugin(AUTOMATION_BUILTIN_PLUGIN.manifest.id),
    );

    expect(registrar.capabilities.map((one) => one.contribution.id)).toEqual(['automation']);
    expect(registrar.controlMethods.map((one) => one.method)).toEqual([
      '@topos/plugin-automation.list',
      '@topos/plugin-automation.read',
      '@topos/plugin-automation.save',
      '@topos/plugin-automation.delete',
      '@topos/plugin-automation.runs',
    ]);
    expect(registrar.cliCommands.map((one) => one.command.name)).toEqual(['automation']);
    expect(registrar.processLifecycles.map((one) => one.contribution.id)).toEqual([
      'automation.scheduler',
    ]);
    expect(registrar.diagnostics.map((one) => one.contribution.id)).toEqual([
      'automation.scheduler',
    ]);
    expect(registrar.runtimeContexts.map((one) => one.contribution.id)).toEqual([
      'automation.runtime',
    ]);
    expect(registrar.toolExtensions).toHaveLength(0);
    expect(registrar.promptDirectories).toHaveLength(1);

    const runtime = registrar.runtimeContexts[0];
    const patch = await runtime?.contribution.contribute({
      run: {} as never,
      config: {} as never,
      services: {
        daemonHealth: () => ({
          state: 'running',
          reason: 'healthy',
          supervision: 'platform',
          lastScheduledEpochMs: 1,
          pid: 1,
        }),
      },
    });
    expect(patch?.toolExtensions).toHaveLength(1);
  });
});
