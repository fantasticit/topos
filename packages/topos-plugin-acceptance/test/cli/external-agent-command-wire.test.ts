import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readExternalConfig } from '@topos/plugin-external-agent';
import { stageWorkspaceBundledPluginCatalog } from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { openProcess } from '@cli/commands/runtime-scopes.js';
import { makeHome, type TempHome } from '@cli-test/fixtures/agent-home.js';

let catalogRoot = '';
let home: TempHome;

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-external-command-catalog-'));
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: [
          {
            package: '@topos/plugin-work',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
          },
          {
            package: '@topos/plugin-external-agent',
            trusted: true,
            removable: false,
            nativeCapabilities: ['process'],
          },
        ],
      },
    },
  });
  const catalog = await stageWorkspaceBundledPluginCatalog(
    workspaceRoot,
    policy,
    'cli',
    catalogRoot,
  );
  await writeFile(path.join(catalogRoot, 'plugin-catalog.json'), `${JSON.stringify(catalog)}\n`);
  home = makeHome();
});

afterAll(async () => {
  await home.cleanup();
  await rm(catalogRoot, { recursive: true, force: true });
});

function environment(extra: Readonly<Record<string, string>> = {}) {
  return home.env({ TOPOS_PLUGIN_CATALOG_ROOT: catalogRoot, ...extra });
}

describe('外部 Agent 插件命令经真实目录进入 CLI', () => {
  it('插件命令写入共享配置，且全局帮助从活跃注册表发现它', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const env = environment();

    const saved = await runCli(
      ['external-agent', 'upsert', 'reviewer', '--provider', 'codex'],
      { out: (line) => out.push(line), err: (line) => err.push(line) },
      { env },
    );
    const helped = await runCli(
      ['--help'],
      { out: (line) => out.push(line), err: (line) => err.push(line) },
      { env },
    );
    const runtime = openProcess({ home: home.home, env });
    try {
      const config = await readExternalConfig(runtime.docs);
      expect(err).toEqual([]);
      expect([saved, helped]).toEqual([0, 0]);
      expect(config.profiles.some((profile) => profile.id === 'reviewer')).toBe(true);
      expect(out.some((line) => line.includes('topos external-agent'))).toBe(true);
    } finally {
      runtime.dispose();
    }
  });

  it('停用插件后命令与动态帮助同时消失，不回退到静态分派', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const env = environment({ TOPOS_EXTERNAL_AGENT: '0' });

    const command = await runCli(
      ['external-agent', 'list'],
      { out: (line) => out.push(line), err: (line) => err.push(line) },
      { env },
    );
    const helped = await runCli(
      ['--help'],
      { out: (line) => out.push(line), err: (line) => err.push(line) },
      { env },
    );

    expect([command, helped]).toEqual([2, 0]);
    expect(out.some((line) => line.includes('topos external-agent'))).toBe(false);
    expect(err).toHaveLength(1);
  });
});
