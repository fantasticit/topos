import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { parseArgs } from '@/commands/args.js';
import { runCommand } from '@/commands/run.js';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';

async function externalOwnerRegistry() {
  const registry = createPluginContributionRegistry();
  const plugin = { id: '@fixture/external-owner', version: '1.0.0', generation: 1 };
  const manifest = {
    id: plugin.id,
    version: plugin.version,
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'fixture-external',
      title: '外部运行夹具',
      description: '验证固定命令通过通用贡献 owner 查询可用性。',
      defaultEnabled: true,
      environmentKey: 'TOPOS_FIXTURE_EXTERNAL',
      dependencies: [],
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
      lifecycles: [],
      providedSlots: [],
      consumedSlots: [],
      cliCommands: [{ id: 'external-agent', summary: '外部运行夹具' }],
    },
  } as never;
  registry.declareManifest(manifest);
  registry.beginActivation(plugin, manifest);
  registry.register(plugin, 'cli-command', 'external-agent', { execute() {} });
  await registry.completeActivation(plugin);
  return registry;
}

it('未注入 catalog 时仍尊重 External 自有的兼容部署门闩', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-disabled-'));
  let starts = 0;
  try {
    const args = parseArgs([
      'run',
      '执行任务',
      '--agent',
      'codex',
      '--project',
      home,
      '--authorize-external-task',
    ]);
    if (args.kind !== 'run') {
      throw new Error('参数解析失败');
    }
    const result = await runCommand(args, {
      io: { out() {}, err() {} },
      env: { TOPOS_HOME: home, TOPOS_EXTERNAL_AGENT: '0' },
      processSupervisor: {
        async dispose() {},
        async launch() {
          starts += 1;
          throw new Error('关闭后不得启动进程');
        },
      },
      connect: async () => {
        throw new Error('外部会话不得调用原生连接器');
      },
    });

    expect(result).not.toBe(0);
    expect(starts).toBe(0);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('CLI 经正式参数和提交入口，无主模型配置也能执行及恢复精确外部会话', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-cli-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  const native = createNodeProcessSupervisor();
  const methods: string[] = [];
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    async launch(options) {
      if (options.command !== 'codex') {
        return native.launch(options);
      }
      let resolve!: (exit: { code: number }) => void;
      return {
        exited: new Promise((done) => {
          resolve = done;
        }),
        end() {},
        async stop() {
          resolve({ code: 0 });
        },
        async write(input) {
          const request = JSON.parse(input) as { id: number; method: string };
          methods.push(request.method);
          const emit = (value: unknown) =>
            options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
          if (request.method === 'initialize') {
            emit({ id: request.id, result: {} });
          }
          if (request.method === 'model/list') {
            emit({ id: request.id, result: { data: [] } });
          }
          if (request.method.startsWith('thread/')) {
            emit({ id: request.id, result: { thread: { id: 'original-thread' } } });
          }
          if (request.method === 'turn/start') {
            emit({ id: request.id, result: { turn: { id: 'turn' } } });
            emit({
              method: 'item/agentMessage/delta',
              params: { itemId: 'answer', delta: '任务输出' },
            });
            emit({
              method: 'turn/completed',
              params: { turn: { id: 'turn', status: 'completed' } },
            });
          }
        },
      };
    },
  };
  const output: string[] = [];
  try {
    const pluginContributions = await externalOwnerRegistry();
    const deps = {
      io: { out: (text: string) => output.push(text), err: (text: string) => output.push(text) },
      env: { AGENT_HOME: home },
      homedir: home,
      processSupervisor: supervisor,
      pluginContributions,
      connect: async () => {
        throw new Error('外部会话不得调用原生连接器');
      },
    };
    for (const flags of [['--agent', 'codex', '--project', project], []]) {
      const args = parseArgs([
        'run',
        '执行任务',
        '--session',
        'external-session',
        '--json',
        '--authorize-external-task',
        ...flags,
      ]);
      expect(args.kind).toBe('run');
      if (args.kind !== 'run') {
        throw new Error('参数解析失败');
      }
      expect(await runCommand(args, deps)).toBe(0);
    }
    expect(methods.filter((method) => method === 'thread/start')).toHaveLength(1);
    expect(methods.filter((method) => method === 'thread/resume')).toHaveLength(1);
  } finally {
    await native.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
