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

  it('插件命令拿到通用持续会话宿主与按 exact owner 签发的进程附件；run 不再认插件参数', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-session-cli-wire-'));
    const home = path.join(root, 'home');
    const packageRoot = path.join(root, 'catalog', 'packages', 'fixture');
    const project = path.join(root, 'project');
    roots.push(root);
    await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
    await mkdir(project, { recursive: true });
    const declares = {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      cliCommands: [{ id: 'fixture-session', title: '会话夹具', description: '验证会话宿主。' }],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    };
    const capability = {
      key: 'fixture-session-cli',
      title: '会话命令夹具',
      description: '验证插件命令经通用会话宿主与进程附件接线。',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    };
    await writeFile(
      path.join(packageRoot, 'package.json'),
      JSON.stringify({
        name: '@fixture/session-cli',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.2',
          runtime: { entry: 'dist/plugin.js' },
          capability,
          declares,
        },
      }),
    );
    await writeFile(
      path.join(packageRoot, 'dist', 'plugin.js'),
      `export default { activate(registrar) {
        registrar.register('cli-command', 'fixture-session', {
          async execute(context) {
            if (context.sessionHost === undefined) throw new Error('MISSING_SESSION_HOST');
            if (context.processRuns === undefined) throw new Error('MISSING_PROCESS_RUNS');
            if (context.workspace === undefined) throw new Error('MISSING_WORKSPACE_READER');
            if (!Array.isArray(await context.workspace.list())) throw new Error('BAD_WORKSPACE_LIST');
            const run = await context.processRuns.open({ runId: 'fixture', workspaceRoot: context.argv[0] });
            try {
              await run.processes.launch({
                requestId: 'fixture', executableId: 'fixture', args: [], inheritEnvKeys: [],
                cwdKind: 'workspace', cwdReference: run.processes.workspaceCwd, network: false,
                gui: false, signals: ['terminate'], readyDeadlineMs: 1, health: 'process',
                restart: { maxAttempts: 0, windowMs: 60000 }, stdout() {}, stderr() {},
              });
              context.io.out('LAUNCHED');
            } catch (error) {
              context.io.out('DENIED');
            } finally {
              await run.close();
            }
            return 9;
          }
        });
      }};\n`,
    );
    const manifest = {
      id: '@fixture/session-cli',
      version: '1.0.0',
      protocol: { major: 1, minor: 2 },
      runtime: { entry: 'dist/plugin.js' },
      capability,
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
            pluginKey: `p_${Buffer.from('@fixture/session-cli').toString('base64url')}`,
            policy: { trusted: true, removable: true, nativeCapabilities: [] },
            dependencyClosure: [],
          },
        ],
      }),
    );
    const env = { TOPOS_HOME: home, TOPOS_PLUGIN_CATALOG_ROOT: path.join(root, 'catalog') };
    const out: string[] = [];
    const err: string[] = [];

    const code = await runCli(
      ['fixture-session', project],
      { out: (text) => out.push(text), err: (text) => err.push(text) },
      { env },
    );

    expect(code).toBe(9);
    // 清单未申请任何可执行文件：附件签发了，但授权仍由 catalog 与 grant 判定。
    expect(out).toEqual(['DENIED']);
    expect(err).toEqual([]);

    // 旧兼容轨已删除：顶层 run 不再把插件参数转交任何插件，走通用参数解析。
    const legacy = await runCli(
      ['run', '任务', '--agent', 'fixture'],
      { out() {}, err() {} },
      { env },
    );
    expect(legacy).toBe(2);
  });
});
