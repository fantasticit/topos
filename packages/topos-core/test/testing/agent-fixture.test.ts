import { afterEach, describe, expect, it } from 'vitest';

import {
  fakeRunner,
  fakeSandbox,
  makeAgentFixture,
  textStep,
  toolStep,
  userInput,
  type AgentFixture,
} from '@/testing/index';

const open: AgentFixture[] = [];
async function fixture(...args: Parameters<typeof makeAgentFixture>): Promise<AgentFixture> {
  const created = await makeAgentFixture(...args);
  open.push(created);
  return created;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((item) => item.cleanup()));
});

describe('makeAgentFixture（从组合根装起）', () => {
  it('能起一个真 agent 跑完一次运行：事件落进真会话日志，宿主事件被收集', async () => {
    const fx = await fixture({ attempts: [textStep('你好')] });

    const result = await fx.agent().start({ input: userInput('在吗') });

    expect(result.status).toBe('ok');
    const records = await fx.records();
    expect(records.some((event) => event.type === 'user.message' && event.text === '在吗')).toBe(
      true,
    );
    expect(
      records.some((event) => event.type === 'assistant.message' && event.text === '你好'),
    ).toBe(true);
    expect(fx.events.length).toBeGreaterThan(0);
    expect(fx.transport.requests).toHaveLength(1);
  });

  it('模型调工具时走的是真的工具套件：未知工具以错误结果回给模型，运行继续到收尾', async () => {
    const fx = await fixture({
      attempts: [toolStep([{ callId: 'c1', name: 'NoSuchTool', input: {} }]), textStep('好')],
    });

    const result = await fx.agent().start({ input: userInput('试') });

    expect(result.status).toBe('ok');
    const records = await fx.records();
    expect(
      records.some(
        (event) => event.type === 'tool.result' && event.callId === 'c1' && event.isError,
      ),
    ).toBe(true);
    expect(fx.transport.requests).toHaveLength(2);
  });

  it('四层作用域都装起来了，工作区根是真实存在的目录', async () => {
    const fx = await fixture({ attempts: [], runId: 'rX', sessionId: 'sX' });

    expect(fx.run.runId).toBe('rX');
    expect(fx.session.sessionId).toBe('sX');
    expect(fx.workspaceRoot).toBe(fx.workspace.scope.root);
    expect((await import('node:fs')).existsSync(fx.workspaceRoot)).toBe(true);
  });

  it('三处替身都真的接进了进程层：传输层、两个子进程运行器、沙箱', async () => {
    const fx = await fixture({ attempts: [], enforcement: 'partial' });

    expect(fx.runtime.transport).toBe(fx.transport);
    expect(fx.runtime.runner).toBe(fx.runner);
    expect(fx.runtime.searchRunner).toBe(fx.searchRunner);
    expect(fx.searchRunner).not.toBe(fx.runner);
    const confined = fx.runtime.sandbox.confine(['ls'], {} as never);
    expect(confined).toMatchObject({ backend: 'fake', enforcement: 'partial' });
  });

  it('自带的 runner 替身会被接进进程层，而不是被新建的顶掉', async () => {
    const own = fakeRunner({ exitCode: 7 });
    const fx = await fixture({ attempts: [], runner: own });

    expect(fx.runner).toBe(own);
    expect(fx.runtime.runner).toBe(own);
  });

  it('显式给定的沙箱接缝压过 enforcement，并原样接进进程层', async () => {
    const custom = fakeSandbox('partial');
    const fx = await fixture({ attempts: [], enforcement: 'full', sandbox: custom });

    expect(fx.runtime.sandbox).toBe(custom);
  });

  it('cleanup 之后 home 被删除', async () => {
    const fx = await makeAgentFixture({ attempts: [] });
    const fs = await import('node:fs');
    expect(fs.existsSync(fx.home)).toBe(true);

    await fx.cleanup();

    expect(fs.existsSync(fx.home)).toBe(false);
  });
});

describe('接缝替身', () => {
  it('fakeSandbox 按指定完整性报告，并把 argv 包起来', () => {
    const confined = fakeSandbox('partial').confine(['ls', '-l'], {} as never);

    expect(confined.enforcement).toBe('partial');
    expect(confined.argv).toEqual(['fake-confine', 'ls', '-l']);
    expect(fakeSandbox().confine(['x'], {} as never).enforcement).toBe('full');
  });

  it('fakeRunner 记录每次调用，结果可覆盖', async () => {
    const runner = fakeRunner({ exitCode: 3, stdout: 'o' });

    const result = await runner.run({ argv: ['a'], cwd: '/w' } as never);

    expect(result).toMatchObject({ exitCode: 3, stdout: 'o', timedOut: false });
    expect(runner.calls).toEqual([{ argv: ['a'], cwd: '/w' }]);
  });
});
