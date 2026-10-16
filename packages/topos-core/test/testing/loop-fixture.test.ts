import { existsSync } from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import {
  completion,
  failingTool,
  fakeTool,
  makeLoopFixture,
  makeToolContext,
  textStep,
  userInput,
  type LoopFixture,
} from '@/testing/index';

const open: LoopFixture[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((item) => item.cleanup()));
});

describe('makeLoopFixture', () => {
  it('日志是真的：写进去的事件原样读回，记账留痕可按 code 计数', async () => {
    const fx = await makeLoopFixture([textStep('x')], { sessionId: 'sess-a' });
    open.push(fx);

    await fx.log.append([
      { type: 'user.message', text: 'hi' },
      { type: 'session.notice', level: 'info', message: '', code: 'c1' },
      { type: 'session.notice', level: 'info', message: '', code: 'c1' },
    ]);

    expect(await fx.records()).toHaveLength(3);
    expect(await fx.noticeCount('c1')).toBe(2);
    expect(await fx.noticeCount('其他')).toBe(0);
  });

  it('工具执行上下文用真文件系统，对象库在工作区之外', async () => {
    const fx = await makeLoopFixture([]);
    open.push(fx);

    expect(existsSync(fx.workspaceRoot)).toBe(true);
    expect(fx.toolContext.policy).toMatchObject({
      mode: 'workspace-write',
      workspaceRoot: fx.workspaceRoot,
    });
  });

  it('传输层、事件汇是共用的：模型客户端吐出的事件进同一个 events 数组', async () => {
    const fx = await makeLoopFixture([textStep('回答')]);
    open.push(fx);

    expect(fx.sink).toBeTypeOf('function');
    fx.sink({ type: 'message.delta', channel: 'assistant', text: 't' } as never);

    expect(fx.events).toHaveLength(1);
    expect(fx.transport.requests).toHaveLength(0);
  });

  it('cleanup 删掉临时区；userInput / completion 是现成的输入与整体响应', async () => {
    const fx = await makeLoopFixture([]);
    await fx.cleanup();

    expect(existsSync(fx.workspaceRoot)).toBe(false);
    expect(userInput('x')).toEqual([{ type: 'user.message', text: 'x' }]);
    expect(completion('y').response).toMatchObject({ text: 'y' });
  });
});

describe('工具替身', () => {
  it('fakeTool 记录入参；reply 给函数时按调用次数变化', async () => {
    const tool = fakeTool({
      name: 't',
      reply: (call) => ({ ok: true, output: `第${call}次` }),
    });

    const first = await tool.execute({ a: 1 }, {} as never);
    const second = await tool.execute({ a: 2 }, {} as never);

    expect(tool.inputs).toEqual([{ a: 1 }, { a: 2 }]);
    expect(first).toEqual({ ok: true, output: '第1次' });
    expect(second).toEqual({ ok: true, output: '第2次' });
    expect(tool.finishedAt).toHaveLength(2);
  });

  it('fakeTool 的 throws 让 execute 抛；缺省回复带工具名', async () => {
    await expect(fakeTool({ name: 'boom', throws: true }).execute({}, {} as never)).rejects.toThrow(
      'boom',
    );
    expect(await fakeTool({ name: 'ok' }).execute({}, {} as never)).toEqual({
      ok: true,
      output: 'ok 完成',
    });
  });

  it('failingTool 以指定失败码失败', async () => {
    const result = await failingTool('f', 'denied' as never).execute({}, {} as never);

    expect(result).toMatchObject({ ok: false, code: 'denied' });
  });
});

describe('makeToolContext', () => {
  it('在临时区里建工作区，file / disk / exists 往返一致，cleanup 清干净', () => {
    const fx = makeToolContext('probe');

    const target = fx.file('sub/a.txt', '内容');

    expect(target.startsWith(fx.root)).toBe(true);
    expect(fx.disk('sub/a.txt')).toBe('内容');
    expect(fx.exists('sub/a.txt')).toBe(true);
    expect(fx.exists('sub/none.txt')).toBe(false);
    expect(fx.ctx.policy).toMatchObject({ workspaceRoot: fx.root });

    fx.cleanup();
    expect(existsSync(fx.base)).toBe(false);
  });
});
