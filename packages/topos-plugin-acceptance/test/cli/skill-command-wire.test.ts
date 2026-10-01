import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { stageWorkspaceBundledPluginCatalog } from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { makeHome, type TempHome } from '@cli-test/fixtures/agent-home.js';

let catalogRoot = '';
let home: TempHome;

beforeAll(async () => {
  catalogRoot = await mkdtemp(path.join(tmpdir(), 'topos-skill-command-catalog-'));
  const workspaceRoot = path.resolve(process.cwd(), '../..');
  const policy = JSON.stringify({
    version: 1,
    profiles: {
      cli: {
        plugins: [
          {
            package: '@topos/plugin-skill',
            trusted: true,
            removable: false,
            nativeCapabilities: [],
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

describe('技能插件命令经真实目录进入 CLI', () => {
  it('CLI 不认识具体命令语法也能执行插件贡献', async () => {
    const source = path.join(home.home, 'source', 'review');
    await mkdir(source, { recursive: true });
    await writeFile(path.join(source, 'SKILL.md'), '---\nname: review\n---\n\n正文\n');
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['skill', 'add', source],
      { out: (line) => out.push(line), err: (line) => err.push(line) },
      { env: home.env({ TOPOS_PLUGIN_CATALOG_ROOT: catalogRoot }) },
    );

    expect(code).toBe(0);
    expect(out.length).toBeGreaterThan(0);
    expect(err).toEqual([]);
  });

  it('参数错误码由插件返回，不经过 CLI 参数联合', async () => {
    const err: string[] = [];
    const code = await runCli(
      ['skill', 'remove'],
      { out: () => undefined, err: (line) => err.push(line) },
      { env: home.env({ TOPOS_PLUGIN_CATALOG_ROOT: catalogRoot }) },
    );

    expect(code).toBe(2);
    expect(err).toHaveLength(1);
  });
});
