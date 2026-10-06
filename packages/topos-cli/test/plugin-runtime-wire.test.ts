import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY } from '@topos/core';
import { createPluginContributionRegistry, pluginPackageDigest } from '@topos/plugin-runtime';

import { runCli } from '@/cli.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { cliPluginEnabled } from '@/commands/plugin-enabled-policy.js';

import { fakeModel, makeHome, saysTurn } from './fixtures/agent-home.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map(async (root) => rm(root, { recursive: true, force: true })),
  );
});

async function syntheticCatalog(
  options: {
    readonly environmentKey?: string;
    readonly defaultEnabled?: boolean;
  } = {},
): Promise<{
  readonly root: string;
  readonly activated: string;
  readonly revoked: string;
  readonly runOpened: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-plugin-catalog-'));
  roots.push(root);
  const packageRoot = path.join(root, 'packages', 'fixture');
  const activated = path.join(root, 'activated');
  const revoked = path.join(root, 'revoked');
  const runOpened = path.join(root, 'run-opened');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist', 'plugin.js'),
    [
      "import { writeFileSync } from 'node:fs';",
      'export function activate(registrar) {',
      `  writeFileSync(${JSON.stringify(activated)}, 'yes');`,
      `  registrar.register('control', 'ping', {}, () => writeFileSync(${JSON.stringify(revoked)}, 'yes'));`,
      `  registrar.register('lifecycle', 'main', { openRun() { writeFileSync(${JSON.stringify(runOpened)}, 'yes'); return { close() {} }; } });`,
      `  registrar.register('consumed-slot', '@fixture/executors', { execute() {} });`,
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
      defaultEnabled: options.defaultEnabled ?? true,
      environmentKey: options.environmentKey ?? 'TOPOS_FIXTURE_PLUGIN',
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
      lifecycles: [{ id: 'main' }],
      providedSlots: [],
      consumedSlots: [{ id: '@fixture/executors' }],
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
  return { root, activated, revoked, runOpened };
}

async function requiredDependencyCatalog(): Promise<{
  readonly root: string;
  readonly consumerRunOpened: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-plugin-dependency-catalog-'));
  roots.push(root);
  const consumerRunOpened = path.join(root, 'consumer-run-opened');
  const specifications = [
    {
      id: '@fixture/provider',
      key: 'provider',
      environmentKey: 'TOPOS_FIXTURE_PROVIDER',
      dependencies: [],
    },
    {
      id: '@fixture/consumer',
      key: 'consumer',
      environmentKey: 'TOPOS_FIXTURE_CONSUMER',
      dependencies: [{ id: '@fixture/provider', range: '^1.0.0', required: true }],
    },
  ] as const;
  const entries = [];
  for (const specification of specifications) {
    const packageRoot = path.join(root, 'packages', specification.key);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await writeFile(
      path.join(packageRoot, 'dist', 'plugin.js'),
      specification.key === 'consumer'
        ? `export function activate(registrar) { registrar.register('lifecycle', 'main', { openRun() { require('node:fs').writeFileSync(${JSON.stringify(consumerRunOpened)}, 'yes'); return { close() {} }; } }); }\n`
        : 'export function activate() {}\n',
    );
    const manifest = {
      id: specification.id,
      version: '1.0.0',
      protocol: { major: 1, minor: 0 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: specification.key,
        title: specification.key,
        description: specification.key,
        defaultEnabled: true,
        environmentKey: specification.environmentKey,
        dependencies: specification.dependencies,
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        lifecycles: specification.key === 'consumer' ? [{ id: 'main' }] : [],
        providedSlots: [],
        consumedSlots: [],
      },
    };
    entries.push({
      manifest,
      packageRoot: `packages/${specification.key}`,
      digest: await pluginPackageDigest(packageRoot),
      pluginKey: `p_${Buffer.from(specification.id).toString('base64url')}`,
      policy: { trusted: true, removable: false, nativeCapabilities: [] },
      dependencyClosure: specification.dependencies.map((dependency) => dependency.id),
    });
  }
  await writeFile(
    path.join(root, 'plugin-catalog.json'),
    JSON.stringify({ version: 1, profile: 'fixture', entries }),
  );
  return { root, consumerRunOpened };
}

describe('CLI 插件 runtime Wire', () => {
  it('环境没有显式裁决时保留发行 profile 的缺省值', () => {
    expect(
      cliPluginEnabled(
        {
          capability: { defaultEnabled: false, environmentKey: 'TOPOS_FIXTURE_PLUGIN' },
        } as never,
        {},
      ),
    ).toBe(false);
  });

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
  });

  it('runCli 从 manifest 声明的部署策略停用 catalog 插件，运行层不打开 lifecycle 或 slot contribution', async () => {
    const environmentKey = 'TOPOS_FIXTURE_PLUGIN';
    const catalog = await syntheticCatalog({ environmentKey });
    const temp = makeHome();
    roots.push(temp.home);
    const model = fakeModel([saysTurn('好')]);

    const code = await runCli(
      ['run', '验证部署开关'],
      { out: () => {}, err: () => {} },
      {
        env: {
          ...temp.env(),
          TOPOS_PLUGIN_CATALOG_ROOT: catalog.root,
          [environmentKey]: '0',
        },
        homedir: temp.home,
        connect: createInProcessConnector({ modelTransport: model }),
      },
    );

    expect(code).toBe(0);
    await expect(readFile(catalog.activated, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(catalog.runOpened, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('新 catalog 把 TOPOS_TEAM 声明为关闭门闩时，旧组合不把 0 二次解释成团队名', async () => {
    const catalog = await syntheticCatalog({ environmentKey: 'TOPOS_TEAM' });
    const temp = makeHome();
    roots.push(temp.home);
    const model = fakeModel([saysTurn('好')]);

    const code = await runCli(
      ['run', '验证迁移期团队门闩'],
      { out: () => {}, err: () => {} },
      {
        env: { ...temp.env(), TOPOS_PLUGIN_CATALOG_ROOT: catalog.root, TOPOS_TEAM: '0' },
        homedir: temp.home,
        connect: createInProcessConnector({ modelTransport: model }),
      },
    );

    expect(code).toBe(0);
    await expect(readFile(catalog.activated, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(catalog.runOpened, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('required 依赖被策略关闭时，每轮旧物化不再单独启用消费方', async () => {
    const catalog = await requiredDependencyCatalog();
    const temp = makeHome();
    roots.push(temp.home);
    const model = fakeModel([saysTurn('好')]);
    const errors: string[] = [];

    const code = await runCli(
      ['run', '验证依赖闭包'],
      { out: () => {}, err: (text) => errors.push(text) },
      {
        env: {
          ...temp.env(),
          TOPOS_PLUGIN_CATALOG_ROOT: catalog.root,
          TOPOS_FIXTURE_PROVIDER: '0',
          TOPOS_FIXTURE_CONSUMER: '1',
        },
        homedir: temp.home,
        connect: createInProcessConnector({ modelTransport: model }),
      },
    );

    expect(errors).toEqual([]);
    expect(code).toBe(0);
    await expect(readFile(catalog.consumerRunOpened, 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('环境未裁决时遵循 catalog profile 的 defaultEnabled', async () => {
    const catalog = await syntheticCatalog({ defaultEnabled: false });
    const temp = makeHome();
    roots.push(temp.home);
    const model = fakeModel([saysTurn('好')]);

    const code = await runCli(
      ['run', '验证 profile 缺省'],
      { out: () => {}, err: () => {} },
      {
        env: { ...temp.env(), TOPOS_PLUGIN_CATALOG_ROOT: catalog.root },
        homedir: temp.home,
        connect: createInProcessConnector({ modelTransport: model }),
      },
    );

    expect(code).toBe(0);
    await expect(readFile(catalog.activated, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(catalog.runOpened, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('已停用的 Team、Subagent、Memory 在下一次真实 CLI run 不打开 lifecycle 或附件', async () => {
    const temp = makeHome();
    roots.push(temp.home);
    const registry = createPluginContributionRegistry();
    let lifecycleOpens = 0;
    let attachments = 0;
    const disabled = ['@topos/plugin-team', '@topos/plugin-subagent', '@topos/plugin-memory'].map(
      (id) => ({ id, version: '1.0.0', generation: 1 }),
    );
    for (const plugin of disabled) {
      registry.register(plugin, 'lifecycle', 'main', {
        openRun: () => {
          lifecycleOpens += 1;
          return { close: () => undefined };
        },
      });
      registry.register(plugin, 'run', 'main', {
        materialize: async () => ({}),
        attach: async ({ config }: { config: object }) => {
          attachments += 1;
          return { config, close: () => undefined };
        },
      });
      await registry.drain(plugin);
    }
    const model = fakeModel([saysTurn('好')]);

    const code = await runCli(
      ['run', '验证停用边界'],
      { out: () => {}, err: () => {} },
      {
        env: temp.env(),
        homedir: temp.home,
        connect: createInProcessConnector({ modelTransport: model, pluginContributions: registry }),
      },
    );

    expect(code).toBe(0);
    expect(lifecycleOpens).toBe(0);
    expect(attachments).toBe(0);
  });
});
