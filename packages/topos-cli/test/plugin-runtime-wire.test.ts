import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPackageDigest } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';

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
  const id = '@fixture/cli-wire';
  const manifest = {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      title: '命令行接线夹具',
      description: '验证命令行组合根只消费通用目录。',
      defaultEnabled: true,
      dependencies: [],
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

    const code = await runCli(
      ['--help'],
      { out: () => {}, err: () => {} },
      {
        env: { TOPOS_HOME: home, TOPOS_PLUGIN_CATALOG_ROOT: catalog.root },
        homedir: home,
      },
    );

    expect(code).toBe(0);
    expect(await readFile(catalog.activated, 'utf8')).toBe('yes');
    expect(await readFile(catalog.revoked, 'utf8')).toBe('yes');
  });
});
