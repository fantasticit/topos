import { externalAgentCommand } from '../../fixtures/cli-external/external-agent-command.js';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openExternalSession } from '../../fixtures/cli-external/external-session.js';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';
it('CLI无主模型运行Gemini并从保存的绑定恢复，不重复创建CLI会话', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-gemini-cli-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  const native = createNodeProcessSupervisor();
  const launches: string[][] = [];
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    launch: async (options) => {
      if (options.command !== 'gemini') {
        return native.launch(options);
      }
      if (options.args.length === 1 && options.args[0] === '--help') {
        options.stdout(
          Buffer.from(
            '--output-format --approval-mode --skip-trust --resume --model --include-directories',
          ),
        );
        return {
          exited: Promise.resolve({ code: 0 }),
          write: async () => {},
          end() {},
          stop: async () => {},
        };
      }
      launches.push([...options.args]);
      let finish!: (exit: { code: number }) => void;
      const emit = (value: unknown) => options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
      return {
        exited: new Promise((resolve) => {
          finish = resolve;
        }),
        stop: async () => finish({ code: 0 }),
        end: () => finish({ code: 0 }),
        write: async () => {
          emit({ type: 'init', session_id: 'same-session', model: 'gemini' });
          emit({ type: 'message', role: 'assistant', content: 'REPLY', delta: true });
          emit({ type: 'result', status: 'success' });
        },
      };
    },
  };
  try {
    const deps = {
      io: { out: (_text: string) => {}, err: (_text: string) => {} },
      env: { AGENT_HOME: home },
      homedir: home,
      processSupervisor: supervisor,
      connect: async () => {
        throw new Error('不能依赖主模型');
      },
    };
    await externalAgentCommand(
      {
        kind: 'external-agent',
        action: 'upsert',
        profile: {
          id: 'gemini',
          name: 'Gemini CLI',
          provider: 'gemini',
          command: 'gemini',
          enabled: true,
        },
      },
      deps,
    );
    for (const extra of [['--agent', 'gemini', '--project', project], []]) {
      const session = await openExternalSession({
        env: deps.env,
        homedir: home,
        sessionId: 'gemini-session',
        ...(extra[1] === undefined ? {} : { agent: extra[1] }),
        ...(extra[3] === undefined ? {} : { project: extra[3] }),
        authorizeTask: true,
        showAuthorization() {},
        supervisor,
      });
      const turn = await session.beginTurn({ runId: 'run', prompt: 'TASK', maxTurns: undefined });
      expect(((await turn.finished) as { status: string }).status).toBe('ok');
      await turn.client.close();
      await session.close();
    }
    expect(launches).toHaveLength(2);
    expect(launches[0]).not.toContain('--resume');
    expect(launches[1]).toContain('same-session');
  } finally {
    await native.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
