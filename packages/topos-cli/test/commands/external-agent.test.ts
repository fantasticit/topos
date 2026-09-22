import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { parseArgs } from '@/commands/args.js';
import { runCommand } from '@/commands/run.js';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';

it('关闭工作项能力后，直接外部执行在任何进程启动前拒绝', async () => {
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
      env: { TOPOS_HOME: home, TOPOS_WORK: '0' },
      externalSupervisor: {
        async dispose() {},
        async launch() {
          starts += 1;
          throw new Error('停用后不得启动进程');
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
    const deps = {
      io: { out: (text: string) => output.push(text), err: (text: string) => output.push(text) },
      env: { AGENT_HOME: home },
      homedir: home,
      externalSupervisor: supervisor,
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
    const disabledResume = parseArgs([
      'run',
      '不得执行',
      '--session',
      'external-session',
      '--authorize-external-task',
    ]);
    if (disabledResume.kind !== 'run') {
      throw new Error('参数解析失败');
    }
    const before = [...methods];
    expect(
      await runCommand(disabledResume, {
        ...deps,
        env: { ...deps.env, TOPOS_WORK: '0' },
      }),
    ).not.toBe(0);
    expect(methods).toEqual(before);
  } finally {
    await native.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
