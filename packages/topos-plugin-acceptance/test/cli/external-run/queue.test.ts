import { mkdtemp, mkdir, access, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it, vi } from 'vitest';
import { ExternalManager } from '@topos/plugin-external-agent';
import type { ProviderTurn } from '@topos/plugin-external-agent';
import { createNodeProcessSupervisor } from '@topos/plugin-external-agent/node';
import { openExternalSession } from '../../fixtures/cli-external/external-session.js';
import { externalAgentCommand } from '../../fixtures/cli-external/external-agent-command.js';
import { externalWireFixture } from '../../fixtures/cli-external/external-wire.js';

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
        command: fixture.command,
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
    declarativeProcesses: true,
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
    connection.client.send({ v: 2, runId: 'queue-run', kind: 'interrupt', seq: 1, ts: Date.now() });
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

it('中止期间cancel读取失败仍结束CLI轮次并由close清理，不产生未处理拒绝', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-cancel-failure-'));
  const fixture = await externalWireFixture(home);
  const env = { ...process.env, TOPOS_HOME: home };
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
    { env, homedir: home, io: { out() {}, err() {} } },
  );
  const session = await openExternalSession({
    env,
    homedir: home,
    agent: 'codex',
    project: fixture.project,
    sessionId: 'cancel-failure',
    authorizeTask: true,
    showAuthorization() {},
    declarativeProcesses: true,
  });
  const cancellation = vi
    .spyOn(ExternalManager.prototype, 'cancel')
    .mockRejectedValue(new Error('CANCEL_READ_FAILED'));
  try {
    const connection = await session.beginTurn({
      runId: 'cancel-run',
      prompt: 'TASK',
      maxTurns: undefined,
    });
    await expect
      .poll(
        () =>
          access(path.join(fixture.project, 'started')).then(
            () => true,
            () => false,
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    connection.client.send({
      v: 2,
      runId: 'cancel-run',
      kind: 'interrupt',
      seq: 1,
      ts: Date.now(),
    });
    await connection.finished;
    await connection.client.close();
    expect(cancellation).toHaveBeenCalled();
  } finally {
    cancellation.mockRestore();
    await session.close();
    await rm(home, { recursive: true, force: true });
  }
}, 20000);

it('正常取消等待旧Provider退出，尾部输出不会串入紧接的新轮次', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-turn-drain-'));
  const project = path.join(home, 'project');
  await mkdir(project);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started = false;
  let draining = false;
  let count = 0;
  const run = async (turn: ProviderTurn) => {
    await turn.emit({ kind: 'session', sessionId: 'provider' });
    if (count++ === 0) {
      started = true;
      await new Promise<void>((resolve) =>
        turn.signal.addEventListener('abort', () => resolve(), { once: true }),
      );
      await gate;
      await turn.emit({ kind: 'text', text: 'OLD_LATE_RESULT' });
      return { status: 'cancelled' as const };
    }
    await turn.emit({ kind: 'text', text: 'NEW_RESULT' });
    return { status: 'completed' as const };
  };
  const dispatch = ExternalManager.prototype.dispatch;
  const wait = ExternalManager.prototype.wait;
  function dispatchWithProvider(
    this: ExternalManager,
    ...args: Parameters<ExternalManager['dispatch']>
  ) {
    this.options.adapters.codex.run = run;
    return dispatch.apply(this, args);
  }
  function waitWithBarrier(this: ExternalManager, ...args: Parameters<ExternalManager['wait']>) {
    if (started && args[2] === undefined) {
      draining = true;
    }
    return wait.apply(this, args);
  }
  const dispatchSpy = vi
    .spyOn(ExternalManager.prototype, 'dispatch')
    .mockImplementation(dispatchWithProvider);
  const waitSpy = vi.spyOn(ExternalManager.prototype, 'wait').mockImplementation(waitWithBarrier);
  const native = createNodeProcessSupervisor();
  const session = await openExternalSession({
    env: { TOPOS_HOME: home },
    homedir: home,
    agent: 'codex',
    project,
    authorizeTask: true,
    showAuthorization() {},
    supervisor: native,
  });
  try {
    const first = await session.beginTurn({ runId: 'first', prompt: 'FIRST', maxTurns: undefined });
    let finished = false;
    void first.finished.then(() => {
      finished = true;
    });
    /*
     * **等的是真实子进程起来，所以上限要按最坏负载给。**
     *
     * `expect.poll` 的缺省上限是 1000 ms，而推送门禁（`tools/pre-push.mjs`）恰恰是
     * **并行跑多个包的 `test:coverage`** ——机器最忙的那一刻正是这条用例最需要时间的
     * 那一刻。实测：单跑这个包全绿，走 push 钩子时这一条超时，于是整道门禁红。
     *
     * 抬的是**条件等待的上限**，判据一个字没动（仍然是「起来了没有」），
     * 与「睡 N 毫秒然后直接断言」是两回事——那条被 `control/rules/coding-standards.md` 禁着。
     */
    const SPAWN_TIMEOUT = 15_000;

    await expect.poll(() => started, { timeout: SPAWN_TIMEOUT }).toBe(true);
    first.client.send({ v: 2, runId: 'first', kind: 'interrupt', seq: 1, ts: Date.now() });
    await expect.poll(() => draining, { timeout: SPAWN_TIMEOUT }).toBe(true);
    expect(finished).toBe(false);
    release();
    await first.finished;
    await first.client.close();
    const second = await session.beginTurn({
      runId: 'second',
      prompt: 'SECOND',
      maxTurns: undefined,
    });
    const texts: string[] = [];
    second.client.onServerFrame((frame) => {
      if (frame.kind === 'event' && frame.event.type === 'message.delta') {
        texts.push(frame.event.text);
      }
    });
    await second.finished;
    expect(texts).toEqual(['NEW_RESULT']);
    await second.client.close();
  } finally {
    release();
    await session.close();
    dispatchSpy.mockRestore();
    waitSpy.mockRestore();
    await native.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 20000);
