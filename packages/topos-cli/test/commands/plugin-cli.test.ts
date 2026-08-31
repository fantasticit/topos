import { mkdtempSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  createKernelPluginRegistry,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import {
  CORE_COMMAND_NAMES,
  createPluginCliRegistry,
  builtinPluginCliCommands,
} from '@/commands/plugin-cli.js';
import { openProcess } from '@/commands/runtime.js';
import { writeBootstrapHome, writeCliConfig } from '@/commands/settings.js';
import { EXIT_CODES } from '@/exit-codes.js';

interface Shell {
  readonly io: { out: (text: string) => void; err: (text: string) => void };
  readonly out: string[];
  readonly err: string[];
}

function capture(): Shell {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (text) => out.push(text), err: (text) => err.push(text) }, out, err };
}

function fakeRegistry() {
  return createKernelPluginRegistry({ reservedCliCommands: CORE_COMMAND_NAMES });
}

describe('插件顶层命令', () => {
  it('帮助从能力声明生成开关与插件配置，不需要宿主字段闭表', async () => {
    const registry = fakeRegistry();
    registry.forPlugin('fixture-help').addCapability({
      id: 'fixture-help',
      requires: [],
      label: '测试能力',
      envKey: 'TOPOS_FIXTURE_SWITCH',
      environment: [{ key: 'TOPOS_FIXTURE_SELECTOR', description: '选择测试配置。' }],
    });
    const shell = capture();
    try {
      expect(
        await runCli(['--help'], shell.io, {
          pluginCliCommands: [],
          pluginCliCapabilities: registry.capabilities,
        }),
      ).toBe(0);
      expect(shell.out.join('\n')).toContain('TOPOS_FIXTURE_SWITCH');
      expect(shell.out.join('\n')).toContain('TOPOS_FIXTURE_SELECTOR');
    } finally {
      registry.dispose();
    }
  });
  it('禁用贡献能力后顶层命令消失，依赖关闭同样移除命令', async () => {
    const definition: KernelPluginDefinition<KernelPluginRegistry> = {
      manifest: {
        id: 'fixture.disabled',
        version: '1.0.0',
        entry: 'fixture.js',
        registers: {
          tools: [],
          events: [],
          interceptors: [],
          experts: [],
          ui: [],
          prompts: [],
          commands: [],
        },
      },
      activate(registry) {
        registry.addCapability({ id: 'fixture-cap', requires: [], envKey: 'TOPOS_FIXTURE' });
        registry.addCliCommand({ name: 'fixture-command', summary: '测试命令', run: () => 0 });
      },
    };
    expect(await builtinPluginCliCommands([definition], undefined, { TOPOS_FIXTURE: '0' })).toEqual(
      [],
    );
    expect(
      await builtinPluginCliCommands([definition], undefined, { TOPOS_FIXTURE: '1' }),
    ).toHaveLength(1);
  });
  it('一个官方模块失败不抹掉其后的命令，并报告失败owner', async () => {
    const manifest = {
      version: '1.0.0',
      entry: 'fixture.js',
      registers: {
        tools: [],
        events: [],
        interceptors: [],
        experts: [],
        ui: [],
        prompts: [],
        commands: [],
      },
    };
    const failures: string[] = [];
    const commands = await builtinPluginCliCommands(
      [
        {
          manifest: { ...manifest, id: 'fixture.broken' },
          activate() {
            throw new Error('broken');
          },
        },
        {
          manifest: { ...manifest, id: 'fixture.working' },
          activate(registry) {
            registry.addCliCommand({ name: 'working-fixture', summary: '测试命令', run: () => 27 });
          },
        },
      ],
      (failure) => failures.push(failure.pluginId),
    );
    expect(failures).toEqual(['fixture.broken']);
    expect(await runCli(['working-fixture'], capture().io, { pluginCliCommands: commands })).toBe(
      27,
    );
  });
  it('工作区服务按请求创建并同时释放工作区与进程，输入服务原样转交', async () => {
    const homedir = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-plugin-workspace-')));
    const registry = fakeRegistry();
    let observed: unknown;
    registry.forPlugin('fixture.workspace').addCliCommand({
      name: 'workspace-fixture',
      summary: '工作区服务测试',
      async run({ services }) {
        const opened = await services.openWorkspace?.({ createIfMissing: true });
        if (opened === undefined) {
          return 21;
        }
        try {
          observed = {
            userId: opened.userId,
            workspaceId: opened.workspace.scope.workspaceId,
            input: await services.readStdin?.(),
          };
          return 0;
        } finally {
          opened.dispose();
        }
      },
    });
    try {
      expect(
        await runCli(['workspace-fixture'], capture().io, {
          env: {
            TOPOS_HOME: homedir,
            TOPOS_USER: 'fixture',
            TOPOS_WORKSPACE: 'default',
            HOME: homedir,
          },
          homedir,
          readStdin: async () => 'input',
          pluginCliCommands: registry.cliCommands,
        }),
      ).toBe(0);
      expect(observed).toEqual({ userId: 'fixture', workspaceId: 'default', input: 'input' });
    } finally {
      await rm(homedir, { recursive: true, force: true });
      registry.dispose();
    }
  });
  it('收集帮助命令后摘掉运行期贡献，重复调用仍能执行独立的命令对象', async () => {
    const definition: KernelPluginDefinition<KernelPluginRegistry> = {
      manifest: {
        id: 'fixture.cli-cleanup',
        version: '1.0.0',
        entry: 'fixture.js',
        registers: {
          tools: [],
          events: [],
          interceptors: [{ id: 'fixture.cli-hook', order: 100 }],
          experts: [],
          ui: [],
          prompts: [],
          commands: [],
        },
      },
      activate(registry) {
        registry.addRunInterceptor({ id: 'fixture.cli-hook', order: 100, attach: () => undefined });
        registry.addCliCommand({ name: 'cleanup-fixture', summary: '测试命令', run: () => 19 });
      },
    };
    const first = await builtinPluginCliCommands([definition]);
    await expect(runCli(['--help'], capture().io, { pluginCliCommands: first })).resolves.toBe(0);
    const second = await builtinPluginCliCommands([definition]);
    await expect(
      runCli(['cleanup-fixture'], capture().io, { pluginCliCommands: second }),
    ).resolves.toBe(19);
    await expect(
      runCli(['cleanup-fixture'], capture().io, { pluginCliCommands: first }),
    ).resolves.toBe(19);
  });
  it('通用服务沿用宿主的引导目录、落盘用户名与注入时钟', async () => {
    const homedir = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-plugin-cli-')));
    const home = path.join(homedir, 'data');
    writeBootstrapHome(home, { homedir });
    const process = openProcess({ home, homedir, env: {} });
    await writeCliConfig(process, { userId: 'plugin-user' });
    process.dispose();
    const registry = fakeRegistry();
    let observed: unknown;
    registry.forPlugin('fixture.scope').addCliCommand({
      name: 'scope-fixture',
      summary: '测试插件作用域',
      async run({ services }) {
        const opened = await services.openProcess();
        try {
          observed = { home: opened.home, userId: opened.userId, now: services.now() };
          return EXIT_CODES.OK;
        } finally {
          opened.dispose();
        }
      },
    });
    try {
      const code = await runCli(['scope-fixture'], capture().io, {
        env: {},
        homedir,
        now: () => 1234,
        pluginCliCommands: registry.cliCommands,
      });
      expect(code).toBe(EXIT_CODES.OK);
      expect(observed).toEqual({ home, userId: 'plugin-user', now: 1234 });
    } finally {
      await rm(homedir, { recursive: true, force: true });
    }
  });

  it('把顶层命令后的参数与宿主上下文原样交给插件，并传播插件退出码', async () => {
    const registry = fakeRegistry();
    registry.forPlugin('fixture.greeter').addCliCommand({
      name: 'greet-fixture',
      summary: '测试插件命令',
      run(context) {
        const target = context.argv[0];
        if (target === undefined) {
          context.io.err('greet-fixture 需要一个名称');
          return EXIT_CODES.USAGE;
        }
        context.io.out([target, context.env.FIXTURE_MARK, context.cwd, context.homedir].join('|'));
        return 17;
      },
    });
    const shell = capture();

    const code = await runCli(['greet-fixture', '小明'], shell.io, {
      env: { FIXTURE_MARK: 'present' },
      cwd: '/workspace',
      homedir: '/users/local',
      pluginCliCommands: registry.cliCommands,
    });

    expect(code).toBe(17);
    expect(shell.out).toEqual(['小明|present|/workspace|/users/local']);
    expect(shell.err).toEqual([]);
  });

  it('参数解析归插件所有，参数错误仍以用法错误码结束', async () => {
    const registry = fakeRegistry();
    registry.forPlugin('fixture.greeter').addCliCommand({
      name: 'greet-fixture',
      summary: '测试插件命令',
      run(context) {
        context.io.err(`收到 ${String(context.argv.length)} 个参数`);
        return EXIT_CODES.USAGE;
      },
    });
    const shell = capture();

    const code = await runCli(['greet-fixture', '--unknown'], shell.io, {
      pluginCliCommands: registry.cliCommands,
    });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.out).toEqual([]);
    expect(shell.err).toEqual(['收到 1 个参数']);
  });

  it('--help 汇集插件自己声明的摘要与用法行', async () => {
    const registry = fakeRegistry();
    registry.forPlugin('fixture.greeter').addCliCommand({
      name: 'greet-fixture',
      summary: '测试插件命令',
      usage: ['topos greet-fixture <名称>', '  --formal  使用正式称呼'],
      run: () => EXIT_CODES.OK,
    });
    const shell = capture();

    await runCli(['--help'], shell.io, { pluginCliCommands: registry.cliCommands });

    expect(shell.out).toHaveLength(1);
    expect(shell.out[0]).toContain('greet-fixture');
    expect(shell.out[0]).toContain('--formal');
  });

  it('核心命令名由同一份闭集保留，插件不能覆盖', () => {
    const registry = createPluginCliRegistry();

    expect(() =>
      registry.forPlugin('fixture.shadow').addCliCommand({
        name: 'run',
        summary: '不应生效',
        run: () => EXIT_CODES.OK,
      }),
    ).toThrow();
  });

  it('两个插件不能注册同一个顶层命令', () => {
    const registry = createPluginCliRegistry();
    registry.forPlugin('fixture.one').addCliCommand({
      name: 'shared-fixture',
      summary: '第一份',
      run: () => EXIT_CODES.OK,
    });

    expect(() =>
      registry.forPlugin('fixture.two').addCliCommand({
        name: 'shared-fixture',
        summary: '第二份',
        run: () => EXIT_CODES.OK,
      }),
    ).toThrow();
  });

  it('未知命令仍走核心的用法错误，加载插件不扩大兜底', async () => {
    const registry = fakeRegistry();
    registry.forPlugin('fixture.greeter').addCliCommand({
      name: 'greet-fixture',
      summary: '测试插件命令',
      run: () => EXIT_CODES.OK,
    });

    await expect(
      runCli(['not-a-fixture-command'], capture().io, {
        pluginCliCommands: registry.cliCommands,
      }),
    ).resolves.toBe(EXIT_CODES.USAGE);
  });

  it('停用后只要不再提供贡献，命令就立即消失', async () => {
    const registry = fakeRegistry();
    registry.forPlugin('fixture.greeter').addCliCommand({
      name: 'greet-fixture',
      summary: '测试插件命令',
      run: () => EXIT_CODES.OK,
    });
    await expect(
      runCli(['greet-fixture'], capture().io, { pluginCliCommands: registry.cliCommands }),
    ).resolves.toBe(EXIT_CODES.OK);

    await expect(runCli(['greet-fixture'], capture().io)).resolves.toBe(EXIT_CODES.USAGE);
  });
});
