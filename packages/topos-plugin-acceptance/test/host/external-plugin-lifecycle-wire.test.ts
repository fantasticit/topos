import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { externalAgentPlugin } from '@topos/plugin-external-agent';
import { activatePlugin, createPluginContributionRegistry } from '@topos/plugin-runtime';
import workPlugin from '@test-plugin/work';
import { expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { disposeTestHost, tempHome } from '@host-test/support.js';

import { externalTasks } from '../fixtures/external-owner.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';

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
  installPluginCatalog(host, OFFICIAL_PLUGIN_CATALOG);
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('first', 'workspace');
    // 宿主不再持有本插件的运行时：用 owner 自己的任务控制面探它在不在。
    await expect(externalTasks(host, 'first', 'workspace')).resolves.toEqual([]);

    await first.revoke();
    expect(registry.generationState(first.plugin)).toBe('disabled');
    await expect(externalTasks(host, 'first', 'workspace')).rejects.toThrow();

    const second = await activatePlugin({
      manifest: await manifest('topos-plugin-external-agent'),
      generation: 2,
      activate: externalAgentPlugin.activate,
      contributionSink: registry,
    });
    await host.workspaceOf('workspace');
    await host.createSession('second', 'workspace');
    await expect(externalTasks(host, 'second', 'workspace')).resolves.toEqual([]);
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
  installPluginCatalog(host, OFFICIAL_PLUGIN_CATALOG);
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('owner', 'workspace');
    await expect(externalTasks(host, 'owner', 'workspace')).resolves.toEqual([]);

    const closing = host.closePluginDataScopes();
    expect(host.closePluginDataScopes()).toBe(closing);
    const disposing = host.dispose();
    expect(host.closePluginDataScopes()).toBe(closing);
    await Promise.all([closing, disposing]);

    await expect(externalTasks(host, 'owner', 'workspace')).rejects.toThrow();
  } finally {
    await disposeTestHost(host, home);
    await external.revoke();
    await work.revoke();
  }
});
