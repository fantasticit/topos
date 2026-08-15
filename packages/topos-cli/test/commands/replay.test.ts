/**
 * `topos replay <sessionId>`（tasks 5.4）。
 *
 * 会话日志里**没有协议帧**，只有会话事实。重放因此是一次**投影**而不是回放录像，
 * 而这条区别有两个必须被守住的后果：
 *
 *  1. **重放不发起任何模型调用。** 一个悄悄重跑一遍的"重放"会花钱、会改工作区，
 *     而且拿到的结果与当时那次并不一样——它已经不是重放了。
 *  2. **重放不敢报原运行成没成。** 日志不记录运行结局；凭空报一个 `ok`
 *     等于造出一条不存在的事实。收尾说的只能是"重放本身完成了"。
 *
 * 投影表逐条守：**漏掉一种事件，那段历史就在重放里凭空消失**，而消失是无声的。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionEvent, StoredRecord } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';

import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { replayCommand, replayEvents } from '@/commands/replay.js';
import { EXIT_CODES } from '@/exit-codes.js';

import { callsToolTurn, fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, TempHome } from '../fixtures/agent-home.js';

const homes: TempHome[] = [];

function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

interface Shell {
  readonly io: { out: (t: string) => void; err: (t: string) => void };
  readonly out: string[];
  readonly err: string[];
}

function capture(): Shell {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, out, err };
}

/** 先真跑一次，留下一份会话日志——重放要重的就是它。 */
async function recordSession(
  env: Readonly<Record<string, string>>,
  sessionId: string,
): Promise<FakeModel> {
  const model = fakeModel([
    callsToolTurn('call-1', 'ask_user', { prompt: '继续吗' }),
    saysTurn('活干完了'),
  ]);
  await runCli(['run', '干点活', '--session', sessionId], capture().io, {
    env,
    connect: createInProcessConnector({ modelTransport: model }),
  });
  return model;
}

function record(seq: number, value: SessionEvent): StoredRecord<SessionEvent> {
  return { seq, value };
}

const CODES = (events: readonly AgentEvent[]): readonly string[] =>
  events.flatMap((event) => ('code' in event && event.code !== undefined ? [event.code] : []));

describe('从日志重建一次运行', () => {
  it('重放能把跑过的那次渲染出来，退出码 0', async () => {
    const env = home().env();
    await recordSession(env, 'sess-1');

    const shell = capture();
    const code = await replayCommand('sess-1', { io: shell.io, env });

    expect(code).toBe(EXIT_CODES.OK);
    // 当时说过的话必须回来——不然重放重的是个空壳。
    expect(shell.out.join('\n')).toContain('活干完了');
  });

  it('**一次模型调用都不发**：重放是投影，不是重跑', async () => {
    const env = home().env();
    await recordSession(env, 'sess-2');

    const replayModel = fakeModel([saysTurn('这句不该出现')]);
    await runCli(['replay', 'sess-2'], capture().io, {
      env,
      connect: createInProcessConnector({ modelTransport: replayModel }),
    });

    expect(replayModel.requests.length).toBe(0);
  });

  it('重放不冒充原运行的结局——它明说自己不知道当时成没成', async () => {
    const env = home().env();
    await recordSession(env, 'sess-3');

    const shell = capture();
    await replayCommand('sess-3', { io: shell.io, env });

    expect(shell.out.join('\n')).toContain('会话日志不记录运行结局');
  });

  it('重放看的是解析出来的那个工作区，不是永远看内置默认', async () => {
    const env = home().env({ [ENV_KEYS.workspace]: 'ws-x' });
    await runCli(['ws', 'new', 'ws-x'], capture().io, { env });
    await recordSession(env, 'sess-4');

    const elsewhere = { ...env, [ENV_KEYS.workspace]: 'default' };
    const found = await replayCommand('sess-4', { io: capture().io, env });
    const missing = await replayCommand('sess-4', { io: capture().io, env: elsewhere });

    expect([found, missing]).toEqual([EXIT_CODES.OK, EXIT_CODES.USAGE]);
  });
});

describe('失败是可读的，不是崩溃', () => {
  it('会话不存在时报出会话与工作区，退出码是配置错误', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'default'], capture().io, { env });

    const shell = capture();
    const code = await replayCommand('never-happened', { io: shell.io, env });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).toContain('never-happened');
    expect(shell.out).toEqual([]);
  });

  it('工作区都不存在时同样是一句话，而不是一段栈', async () => {
    const shell = capture();
    const code = await replayCommand('whatever', {
      io: shell.io,
      env: home().env({ [ENV_KEYS.workspace]: 'no-such-workspace' }),
    });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).not.toContain('at ');
  });

  it('`topos replay` 经分派走到重放，退出码由重放说了算', async () => {
    const env = home().env();
    const shell = capture();

    expect(await runCli(['replay', 'ghost'], shell.io, { env })).toBe(EXIT_CODES.USAGE);
  });
});

describe('投影表：每一种会话事实都留下痕迹', () => {
  it('末尾必有终态，否则界面上永远没有收尾', () => {
    const events = replayEvents([record(1, { type: 'session.started', sessionId: 's' })]);

    expect(events[events.length - 1]?.type).toBe('run.finished');
  });

  it('助手说的话带显式结束信号——已落进日志的文本按定义不会再变', () => {
    const events = replayEvents([record(1, { type: 'assistant.message', text: '你好' })]);

    expect(events.map((event) => event.type)).toEqual([
      'message.delta',
      'message.end',
      'notice',
      'run.finished',
    ]);
  });

  it('只调工具不说话时不发空文本，只发工具事件', () => {
    const events = replayEvents([
      record(1, {
        type: 'assistant.message',
        toolCalls: [{ callId: 'c1', name: 'Read', input: {} }],
      }),
    ]);

    expect(events.map((event) => event.type)).toEqual(['tool.started', 'notice', 'run.finished']);
  });

  it('工具出错与工具成功不是同一个结局', () => {
    const failed = replayEvents([
      record(1, { type: 'tool.result', callId: 'c1', name: 'Read', output: '', isError: true }),
    ]);
    const fine = replayEvents([
      record(1, { type: 'tool.result', callId: 'c1', name: 'Read', output: '' }),
    ]);

    // 工具名从日志的 `tool.result.name` 直取：协议把 `name` 定成必填之后，
    // 重放不再退化成"一串调用标识"。
    expect([failed[0], fine[0]]).toEqual([
      { type: 'tool.finished', callId: 'c1', kind: 'other', name: 'Read', status: 'error' },
      { type: 'tool.finished', callId: 'c1', kind: 'other', name: 'Read', status: 'ok' },
    ]);
  });

  it('派生标记与会话提示各自留痕，且带上可归因的码', () => {
    const events = replayEvents([
      record(1, { type: 'session.forked', parentSessionId: 'p', parentSeq: 7, seedCount: 2 }),
      record(2, { type: 'session.notice', level: 'warn', message: '有点问题', code: 'X' }),
    ]);

    expect(CODES(events)).toContain('topos.replay.forked');
    expect(CODES(events)).toContain('X');
  });

  it('模型可见的输入类事件**一条都不丢**，降级成带码的提示而不是消失', () => {
    const inputs: readonly SessionEvent[] = [
      { type: 'system.prompt', text: '规矩' },
      { type: 'memory.injected', scope: 'session', text: '记得什么' },
      { type: 'work.injected', text: '待办' },
      { type: 'compaction.summary', summary: '压缩过', replacesThroughSeq: 3 },
    ];
    const events = replayEvents(inputs.map((value, index) => record(index + 1, value)));

    expect(CODES(events)).toEqual(
      expect.arrayContaining(inputs.map((input) => `topos.replay.${input.type}`)),
    );
  });

  it('用户说的话进重放，且与助手的话走的不是同一种事件', () => {
    const events = replayEvents([record(1, { type: 'user.message', text: '帮我干活' })]);

    expect(events[0]).toEqual({
      type: 'notice',
      level: 'info',
      code: 'topos.replay.user',
      message: '帮我干活',
    });
  });

  it('轮数报的是日志条数——重放没有"轮"，只有记录', () => {
    const events = replayEvents([
      record(1, { type: 'user.message', text: 'a' }),
      record(2, { type: 'user.message', text: 'b' }),
    ]);
    const finished = events[events.length - 1];

    expect(finished?.type === 'run.finished' ? finished.usage.turns : -1).toBe(2);
  });
});
