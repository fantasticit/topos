/**
 * 发行清单里全部插件激活后，**每一份 control 贡献都带平台契约标记**
 * （`api: 'topos.platform-control.v1'`）。
 *
 * 旧式 control（只带 `methods` + `handle`）曾被宿主执行并拿到宿主全量对象；硬切后它在注册期即被拒。
 * 这里从发行物一侧再核一遍：清单声明的每个 control 方法都真实注册、且注册的值是契约形状——
 * 一个被契约门拒掉的插件不会因为「注册表里没有它的 control」而让本条悄悄通过。
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  isPlatformControlContribution,
  stageWorkspaceBundledPluginCatalog,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';

const cleanups: (() => Promise<void>)[] = [];

afterAll(async () => {
  for (const cleanup of cleanups.reverse()) {
    await cleanup();
  }
});

async function startProfile(profile: string): Promise<PluginRuntimeHost> {
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const catalogRoot = await mkdtemp(path.join(tmpdir(), `topos-control-contract-${profile}-`));
  const policy = await readFile(
    path.join(workspaceRoot, 'distribution/topos-plugin-bundles.json'),
    'utf8',
  );
  const catalog = await stageWorkspaceBundledPluginCatalog(
    workspaceRoot,
    policy,
    profile,
    catalogRoot,
  );
  await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  const host = await startFilesystemPluginRuntimeHost({ bundledRoot: catalogRoot });
  cleanups.push(async () => {
    await host.revoke();
    await rm(catalogRoot, { recursive: true, force: true });
  });
  return host;
}

// 桌面清单是命令行清单的超集；两份不能在同一进程里各起一次（模型可见投影是进程级登记）。
describe('发行清单 desktop 的 control 贡献', () => {
  it('清单声明的每个 control 方法都注册成平台契约形状', async () => {
    const host = await startProfile('desktop');
    const disabled = host.catalog.filter((entry) => !entry.manifest.capability.defaultEnabled);
    expect(disabled.length).toBeGreaterThan(0);
    expect(disabled.every((entry) => entry.state === 'disabled')).toBe(true);
    await host.setEnabledPluginIds(new Set(host.catalog.map((entry) => entry.manifest.id)));
    const declared = host.catalog.flatMap((entry) =>
      entry.manifest.declares.controls.map((method) => `${entry.manifest.id}#${method}`),
    );
    const registered = host.registry.list('control');
    const contracted = registered
      .filter((record) => isPlatformControlContribution(record.value))
      .filter((record) =>
        (record.value as { methods: readonly string[] }).methods.includes(record.id),
      )
      .map((record) => `${record.plugin.id}#${record.id}`);

    expect(declared.length).toBeGreaterThan(0);
    expect(host.catalog.filter((entry) => entry.state !== 'active')).toEqual([]);
    expect(registered.map((record) => `${record.plugin.id}#${record.id}`).sort()).toEqual(
      [...declared].sort(),
    );
    expect(contracted.sort()).toEqual([...declared].sort());
    // 空闲时实测 15–19 秒，门禁并行时曾达约 28 秒；高负载时可能翻倍。
  }, 60_000);
});
