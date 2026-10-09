import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { openExternalSession } from '../../fixtures/cli-external/external-session.js';
import { externalAgentCommand } from '../../fixtures/cli-external/external-agent-command.js';
import { externalWireFixture } from '../../fixtures/cli-external/external-wire.js';

it('恢复后新建会话不继承旧任务标识，并创建新的 Provider 会话', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-new-'));
  const fixture = await externalWireFixture(home);
  await writeFile(path.join(fixture.project, 'release'), '');
  const env = { ...process.env, TOPOS_HOME: home, TOPOS_USER: 'local', TOPOS_WORKSPACE: 'default' };
  const output: string[] = [];
  const deps = {
    env,
    homedir: home,
    io: {
      out: (text: string) => output.push(text),
      err: (text: string) => {
        throw new Error(text);
      },
    },
  };
  const options = {
    env,
    homedir: home,
    sessionId: 'original',
    authorizeTask: true,
    showAuthorization() {},
    declarativeProcesses: true,
  };
  try {
    await externalAgentCommand(
      {
        kind: 'external-agent',
        action: 'upsert',
        profile: {
          id: 'codex',
          name: 'Codex',
          provider: 'codex',
          command: fixture.command,
          enabled: true,
        },
      },
      deps,
    );
    const first = await openExternalSession({
      ...options,
      agent: 'codex',
      project: fixture.project,
    });
    const connection = await first.beginTurn({
      runId: 'first',
      prompt: 'first',
      maxTurns: undefined,
    });
    expect(((await connection.finished) as { status: string }).status).toBe('ok');
    await connection.client.close();
    await first.close();
    const restored = await openExternalSession(options);
    try {
      const newId = restored.renew();
      expect(newId).not.toBe('original');
      const next = await restored.beginTurn({
        runId: 'new',
        prompt: 'new task',
        maxTurns: undefined,
      });
      expect(((await next.finished) as { status: string }).status).toBe('ok');
      await next.client.close();
    } finally {
      await restored.close();
    }
    output.length = 0;
    await externalAgentCommand({ kind: 'external-agent', action: 'tasks' }, deps);
    const tasks = JSON.parse(output.join('')) as {
      id: string;
      sessionId: string;
      providerSessionId: string;
    }[];
    expect(new Set(tasks.map((task) => task.id)).size).toBe(2);
    expect(new Set(tasks.map((task) => task.providerSessionId)).size).toBe(2);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}, 30000);
