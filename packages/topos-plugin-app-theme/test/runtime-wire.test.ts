import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  applyKernelPluginRuntimeContexts,
  beginRun,
  createKernelPluginRegistry,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type AgentConfig,
  type PluginRuntimeServices,
  type ToolContext,
} from '@topos/core';
import { expect, it } from 'vitest';
import { APP_THEME_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { appThemeConfigOf } from '@/runtime';
import { createAppThemeTools } from '@/tools';
import { themesRoot } from '@/store';

it('真实运行安装器给工具提供外观持久化端口，缺少宿主事实时不安装工具', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'theme-runtime-wire-'));
  const process = createProcessContext({ home });
  const workspace = await openWorkspaceContext(process, {
    userId: 'local',
    workspaceId: 'default',
    createIfMissing: true,
  });
  const session = openSessionContext(workspace, { sessionId: 'session' });
  const run = beginRun(session, { runId: 'run' });
  const registry = createKernelPluginRegistry();
  await activateKernelPluginDefinition(registry, APP_THEME_BUILTIN_PLUGIN);
  let appearance: unknown = { scheme: 'dark', skinId: 'custom', font: 'serif', typeSize: 14 };
  const config: AgentConfig = {
    modelName: 'test',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ask: async () => ({ outcome: 'answered', choiceId: 'apply' }),
  };
  const services: PluginRuntimeServices = {
    hostKind: 'desktop',
    configuration: () => ({ appearance }),
    updateConfiguration: async (_namespace, patch) => {
      appearance = patch.appearance;
    },
    daemonHealth: () => ({
      state: 'running',
      reason: 'healthy',
      supervision: 'platform',
      lastScheduledEpochMs: 1,
      pid: 1,
    }),
  };
  try {
    const installed = await applyKernelPluginRuntimeContexts(
      registry.runtimeContexts,
      run,
      config,
      services,
    );
    expect(installed.runtimeWritableRoots).toContain(themesRoot(process.home));
    expect(installed.toolExtensions).toHaveLength(1);
    const theme = appThemeConfigOf(installed);
    if (!theme) {
      throw new Error('主题运行配置未安装');
    }
    const typography = createAppThemeTools(theme).find((tool) => tool.name === 'theme_typography')!;
    const result = await typography.execute({ typeSize: 20 }, {
      policy: { mode: 'workspace-write', workspaceRoot: workspace.scope.root },
    } as ToolContext);
    expect(result.ok).toBe(true);
    expect(appearance).toEqual({ scheme: 'dark', skinId: 'custom', font: 'serif', typeSize: 20 });
    appearance = undefined;
    expect(theme.appearance.read()).toEqual({});
    await theme.appearance.write({ font: 'monospace' });
    expect(appearance).toEqual({ font: 'monospace' });
    for (const unsupported of [
      { ...services, hostKind: 'cli' as const },
      { daemonHealth: services.daemonHealth, hostKind: 'desktop' as const },
    ]) {
      const absent = await applyKernelPluginRuntimeContexts(
        registry.runtimeContexts,
        run,
        config,
        unsupported,
      );
      expect(appThemeConfigOf(absent)).toBeUndefined();
      expect(absent.toolExtensions).toEqual([]);
    }
    const withoutAsk: AgentConfig = {
      modelName: 'test',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
    };
    expect(
      appThemeConfigOf(
        await applyKernelPluginRuntimeContexts(registry.runtimeContexts, run, withoutAsk, services),
      ),
    ).toBeUndefined();
    const withoutRead: PluginRuntimeServices = {
      hostKind: 'desktop',
      daemonHealth: services.daemonHealth,
      updateConfiguration: async (_namespace, patch) => {
        appearance = patch.appearance;
      },
    };
    const fallback = appThemeConfigOf(
      await applyKernelPluginRuntimeContexts(registry.runtimeContexts, run, config, withoutRead),
    )!;
    await fallback.appearance.write({ typeSize: 16 });
    expect(appearance).toEqual({ typeSize: 16 });
  } finally {
    registry.dispose();
    run.dispose();
    session.dispose();
    workspace.dispose();
    process.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
