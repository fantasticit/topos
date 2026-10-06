import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pluginPackageDigest } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('插件 CLI 命令真实目录纵切', () => {
  it('新增命令只增加插件清单与入口，不改 CLI 参数表或分派器', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-cli-command-'));
    const home = path.join(root, 'home');
    const packageRoot = path.join(root, 'catalog', 'packages', 'fixture');
    roots.push(root);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    const declares = {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      cliCommands: [{ id: 'hello', title: '问候', description: '输出传入参数。' }],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    };
    await writeFile(
      path.join(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/cli',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.1',
          runtime: { entry: 'dist/plugin.js' },
          capability: {
            key: 'fixture-cli',
            title: '命令夹具',
            description: '验证通用 CLI 命令贡献。',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares,
        },
      }),
    );
    await writeFile(
      path.join(packageRoot, 'dist', 'plugin.js'),
      `export default { activate(registrar) {
        registrar.register('cli-command', 'hello', {
          execute(context) {
            context.io.out(context.userId + ':' + context.argv.join(','));
            return 9;
          }
        });
      }};\n`,
    );
    const digest = await pluginPackageDigest(packageRoot);
    const catalog = {
      version: 1,
      profile: 'cli',
      entries: [
        {
          manifest: {
            id: '@fixture/cli',
            version: '1.0.0',
            protocol: { major: 1, minor: 1 },
            runtime: { entry: 'dist/plugin.js' },
            capability: {
              key: 'fixture-cli',
              title: '命令夹具',
              description: '验证通用 CLI 命令贡献。',
              defaultEnabled: true,
              activation: 'next-run',
              dependencies: [],
              requires: [],
              modelSlots: [],
            },
            declares,
          },
          packageRoot: 'packages/fixture',
          digest,
          pluginKey: `p_${Buffer.from('@fixture/cli').toString('base64url')}`,
          policy: { trusted: true, removable: true, nativeCapabilities: [] },
          dependencyClosure: [],
        },
      ],
    };
    await writeFile(
      path.join(root, 'catalog', 'plugin-catalog.json'),
      `${JSON.stringify(catalog)}\n`,
    );
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['hello', 'one', 'two'],
      { out: (text) => out.push(text), err: (text) => err.push(text) },
      { env: { TOPOS_HOME: home, TOPOS_PLUGIN_CATALOG_ROOT: path.join(root, 'catalog') } },
    );

    expect(code).toBe(9);
    expect(out).toEqual(['local:one,two']);
    expect(err).toEqual([]);
  });

  it('旧 run alias 在静态 parser 前交给 active owner contribution', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-legacy-cli-wire-'));
    const home = path.join(root, 'home');
    const packageRoot = path.join(root, 'catalog', 'packages', 'fixture');
    roots.push(root);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    const declares = {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      legacyCliCompatibilities: [
        {
          id: 'legacy-run',
          version: 1,
          command: 'run',
          triggerOptions: ['--fixture-agent'],
          removeIn: '2.0.0',
        },
      ],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    };
    await writeFile(
      path.join(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/legacy-cli',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.2',
          runtime: { entry: 'dist/plugin.js' },
          capability: {
            key: 'fixture-legacy-cli',
            title: '兼容命令夹具',
            description: '验证旧命令通过 owner contribution 接线。',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares,
        },
      }),
    );
    await writeFile(
      path.join(packageRoot, 'dist', 'plugin.js'),
      `export default { activate(registrar) {
        registrar.register('legacy-cli-compatibility', 'legacy-run', {
          claim() { return true; },
          execute(context) {
            if (context.sessionHost === undefined) throw new Error('MISSING_SESSION_HOST');
            context.io.out(context.argv.join(','));
            return 9;
          }
        });
      }};\n`,
    );
    const manifest = {
      id: '@fixture/legacy-cli',
      version: '1.0.0',
      protocol: { major: 1, minor: 2 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'fixture-legacy-cli',
        title: '兼容命令夹具',
        description: '验证旧命令通过 owner contribution 接线。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares,
    };
    await writeFile(
      path.join(root, 'catalog', 'plugin-catalog.json'),
      JSON.stringify({
        version: 1,
        profile: 'cli',
        entries: [
          {
            manifest,
            packageRoot: 'packages/fixture',
            digest: await pluginPackageDigest(packageRoot),
            pluginKey: `p_${Buffer.from('@fixture/legacy-cli').toString('base64url')}`,
            policy: { trusted: true, removable: true, nativeCapabilities: [] },
            dependencyClosure: [],
          },
        ],
      }),
    );
    const out: string[] = [];

    const code = await runCli(
      ['run', '任务', '--fixture-agent', 'fixture'],
      { out: (text) => out.push(text), err() {} },
      { env: { TOPOS_HOME: home, TOPOS_PLUGIN_CATALOG_ROOT: path.join(root, 'catalog') } },
    );

    expect(code).toBe(9);
    expect(out).toEqual(['任务,--fixture-agent,fixture']);
  });
});
