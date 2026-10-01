import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY } from '@topos/core';
import { createPluginContributionRegistry, pluginPackageDigest } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';

import { fakeModel, makeHome, saysTurn } from './fixtures/agent-home.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

async function syntheticCatalog(): Promise<{
  readonly root: string;
  readonly activated: string;
  readonly revoked: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-plugin-catalog-'));
  roots.push(root);
  const packageRoot = path.join(root, 'packages', 'fixture');
  const activated = path.join(root, 'activated');
  const revoked = path.join(root, 'revoked');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    [
      "import { writeFileSync } from 'node:fs';",
      'export function activate(registrar) {',
      `  writeFileSync(${JSON.stringify(activated)}, 'yes');`,
      `  registrar.register('control', 'ping', {}, () => writeFileSync(${JSON.stringify(revoked)}, 'yes'));`,
      '}',
      '',
    ].join('\n'),
  );
  await writeFile(
    path.join(packageRoot, 'dist', 'migrate.js'),
    [
      'export function migrate() {',
      "  return { writes: [{ target: { locator: 'doc:config.json', selector: '/extensions/fixture' }, value: { migrated: true } }], secretWrites: [], cleanup: [] };",
      '}',
      '',
    ].join('\n'),
  );
  const id = '@fixture/cli-wire';
  const manifest = {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    migration: {
      entry: 'dist/migrate.js',
      legacySources: [
        { id: 'legacy', locator: 'doc:config.json', selectors: ['/legacy'], required: true },
      ],
      targets: [{ locator: 'doc:config.json', selectors: ['/extensions/fixture'] }],
    },
    capability: {
      key: 'cli-wire-fixture',
      title: '命令行接线夹具',
      description: '验证命令行组合根只消费通用目录。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: ['ping'],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
  await writeFile(
    path.join(root, 'plugin-catalog.json'),
    JSON.stringify({
      version: 1,
      profile: 'fixture',
      entries: [
        {
          manifest,
          packageRoot: 'packages/fixture',
          digest: await pluginPackageDigest(packageRoot),
          pluginKey: `p_${Buffer.from(id).toString('base64url')}`,
          policy: { trusted: true, removable: false, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    }),
  );
  return { root, activated, revoked };
}

describe('CLI 插件 runtime Wire', () => {
  it('一条命令只给 catalog 根即可激活，并在退出前撤销', async () => {
    const catalog = await syntheticCatalog();
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-plugin-home-'));
    roots.push(home);
    await writeFile(
      path.join(home, SYSTEM_CONFIG_KEY),
      JSON.stringify({ version: 2, legacy: true, extensions: {} }),
    );

    const code = await runCli(
      ['--help'],
      { out: () => {}, err: () => {} },
      {
        env: { TOPOS_HOME: home, TOPOS_PLUGIN_CATALOG_ROOT: catalog.root },
        homedir: home,
      },
    );

    expect(code).toBe(0);
    expect(JSON.parse(await readFile(path.join(home, SYSTEM_CONFIG_KEY), 'utf8'))).toMatchObject({
      extensions: { fixture: { migrated: true } },
    });
    expect(await readFile(catalog.activated, 'utf8')).toBe('yes');
    expect(await readFile(catalog.revoked, 'utf8')).toBe('yes');
  });

  it('通用贡献表里的工具扩展进入模型工具表', async () => {
    const temp = makeHome();
    roots.push(temp.home);
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/catalog-tool', version: '1.0.0', generation: 1 },
      'tool',
      'catalog_ping',
      {
        toolExtension: () => [
          {
            name: 'catalog_ping',
            description: '目录贡献工具',
            inputSchema: { type: 'object', properties: {}, required: [] },
            execute: async () => ({ ok: true, output: '' }),
          },
        ],
      },
    );
    const model = fakeModel([saysTurn('好')]);

    const code = await runCli(
      ['run', '验证目录工具'],
      { out: () => {}, err: () => {} },
      {
        env: temp.env(),
        homedir: temp.home,
        connect: createInProcessConnector({ modelTransport: model, pluginContributions: registry }),
      },
    );

    expect(code).toBe(0);
    const names = model.requests[0]?.tools?.map((tool) => tool.name) ?? [];
    expect(names).toContain('catalog_ping');
    expect(names).not.toContain('wiki_init');
  });
});
