import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openExternalSession } from '../../fixtures/cli-external/external-session.js';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';
it('CLI无主模型运行Antigravity并从保存的绑定恢复，不重复创建CLI会话', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-antigravity-cli-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  const native = createNodeProcessSupervisor();
  const launches: string[][] = [];
  const supervisor: ProcessSupervisor = {
    dispose: () => native.dispose(),
    launch: async (options) => {
      if (options.command !== 'agy') {
        return native.launch(options);
      }
      if (options.args[0] === '--help') {
        options.stdout(
          Buffer.from(
            '--input-format --output-format --conversation --dangerously-skip-permissions --add-dir --model --effort',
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
          emit({ event: 'init', conversation_id: 'same-session' });
          emit({
            event: 'step_update',
            step_update: {
              conversation_id: 'same-session',
              step_index: 1,
              state: 'DONE',
              step_type: 'agent_response',
              text_delta: 'REPLY',
            },
          });
          emit({ event: 'result', result: { conversation_id: 'same-session', status: 'SUCCESS' } });
        },
      };
    },
  };
  try {
    for (const extra of [['--agent', 'antigravity', '--project', project], []]) {
      const session = await openExternalSession({
        env: { AGENT_HOME: home },
        homedir: home,
        sessionId: 'antigravity-session',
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
    expect(launches[0]).not.toContain('--conversation');
    expect(launches[1]).toContain('same-session');
  } finally {
    await native.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
