import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { externalAgentPlugin } from '@topos/plugin-external-agent';
import { activatePlugin, createPluginContributionRegistry } from '@topos/plugin-runtime';
import workPlugin from '@test-plugin/work';
import { expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { externalRuntimeIfOpen } from '@/external-agent-runtime.js';
import { disposeTestHost, tempHome } from '@host-test/support.js';

async function manifest(packageName: string) {
  const source = await readFile(
    path.resolve(process.cwd(), `../${packageName}/package.json`),
    'utf8',
  );
  return parseToposPluginManifest(source);
}

it('真实激活代际停用后排空外部 runtime，重新启用不复用旧 epoch', async () => {
  const home = await tempHome();
  const registry = createPluginContributionRegistry();
  const work = await activatePlugin({
    manifest: await manifest('topos-plugin-work'),
    generation: 1,
    activate: workPlugin.activate,
    contributionSink: registry,
  });
  const first = await activatePlugin({
    manifest: await manifest('topos-plugin-external-agent'),
    generation: 1,
    activate: externalAgentPlugin.activate,
    contributionSink: registry,
  });
  const host = new ToposHost({ home, homedir: home, env: {}, pluginContributions: registry });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('first', 'workspace');
    const oldRuntime = externalRuntimeIfOpen(host);
    expect(oldRuntime).toBeDefined();
    expect(oldRuntime).not.toHaveProperty('manager');
    expect(oldRuntime).not.toHaveProperty('close');
    await oldRuntime?.openSession('workspace', 'first');

    await first.revoke();
    expect(registry.generationState(first.plugin)).toBe('disabled');
    expect(externalRuntimeIfOpen(host)).toBeUndefined();
    await expect(oldRuntime?.openSession('workspace', 'late')).rejects.toThrow('已关闭');

    const second = await activatePlugin({
      manifest: await manifest('topos-plugin-external-agent'),
      generation: 2,
      activate: externalAgentPlugin.activate,
      contributionSink: registry,
    });
    await host.workspaceOf('workspace');
    await host.createSession('second', 'workspace');
    const nextRuntime = externalRuntimeIfOpen(host);
    expect(nextRuntime).toBeDefined();
    expect(nextRuntime === oldRuntime).toBe(false);
    await expect(nextRuntime?.openSession('workspace', 'second')).resolves.toBeDefined();
    await second.revoke();
  } finally {
    await disposeTestHost(host, home);
    await work.revoke();
  }
});

it('通用插件数据作用域关闭真实 owner runtime，dispose 复用同一门闩', async () => {
  const home = await tempHome();
  const registry = createPluginContributionRegistry();
  const work = await activatePlugin({
    manifest: await manifest('topos-plugin-work'),
    generation: 1,
    activate: workPlugin.activate,
    contributionSink: registry,
  });
  const external = await activatePlugin({
    manifest: await manifest('topos-plugin-external-agent'),
    generation: 1,
    activate: externalAgentPlugin.activate,
    contributionSink: registry,
  });
  const host = new ToposHost({ home, homedir: home, env: {}, pluginContributions: registry });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('owner', 'workspace');
    const runtime = externalRuntimeIfOpen(host);
    expect(runtime).toBeDefined();
    await runtime?.openSession('workspace', 'owner');

    const closing = host.closePluginDataScopes();
    expect(host.closePluginDataScopes()).toBe(closing);
    const disposing = host.dispose();
    expect(host.closePluginDataScopes()).toBe(closing);
    await Promise.all([closing, disposing]);

    expect(externalRuntimeIfOpen(host)).toBeUndefined();
    await expect(runtime?.openSession('workspace', 'late')).rejects.toThrow('已关闭');
  } finally {
    await disposeTestHost(host, home);
    await external.revoke();
    await work.revoke();
  }
});
