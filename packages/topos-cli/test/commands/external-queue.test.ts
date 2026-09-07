import { mkdtemp, access, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { openExternalSession } from '@/commands/external-session.js';
import { externalAgentCommand } from '@/commands/external-agent.js';
import { externalWireFixture } from '@test/fixtures/external-wire.js';

it('CLI 执行中追加的指令持久入队，中断后队列清空且不启动下一轮', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-queue-'));
  const fixture = await externalWireFixture(home);
  const env = { ...process.env, TOPOS_HOME: home };
  const result: string[] = [];
  const deps = {
    env,
    homedir: home,
    io: {
      out: (text: string) => result.push(text),
      err: (text: string) => {
        throw new Error(text);
      },
    },
  };
  await externalAgentCommand(
    {
      kind: 'external-agent',
      action: 'upsert',
      profile: {
        id: 'codex',
        name: 'Codex',
        provider: 'codex',
        command: process.execPath,
        enabled: true,
      },
    },
    deps,
  );
  const session = await openExternalSession({
    env,
    homedir: home,
    agent: 'codex',
    project: fixture.project,
    sessionId: 'queue-session',
    authorizeTask: true,
    showAuthorization() {},
  });
  try {
    const connection = await session.beginTurn({
      runId: 'queue-run',
      prompt: '执行任务',
      maxTurns: undefined,
    });
    await expect
      .poll(
        async () =>
          access(path.join(fixture.project, 'started')).then(
            () => true,
            () => false,
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    expect(session.enqueue).toBeTypeOf('function');
    await session.enqueue!('追加任务');
    result.length = 0;
    await externalAgentCommand({ kind: 'external-agent', action: 'tasks' }, deps);
    const task = JSON.parse(result.join(''))[0];
    expect(task.queue.map((item: { text: string }) => item.text)).toEqual(['追加任务']);
    connection.client.send({ v: 1, runId: 'queue-run', kind: 'interrupt', seq: 1, ts: Date.now() });
    await connection.finished;
    await connection.client.close();
    result.length = 0;
    await externalAgentCommand(
      { kind: 'external-agent', action: 'inspect', id: task.id, sessionId: 'queue-session' },
      deps,
    );
    expect(JSON.parse(result.join(''))).toMatchObject({ status: 'cancelled', queue: [] });
  } finally {
    await session.close();
    await rm(home, { recursive: true, force: true });
  }
}, 40000);
