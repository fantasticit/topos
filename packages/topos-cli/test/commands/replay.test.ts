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
import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it } from 'vitest';
import { openSessionLog, toolPresentationReceiptPayload } from '@topos/core';
import type { SessionEvent, StoredRecord } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';

import { runCli } from '@/cli.js';
import { ENV_KEYS, readConfig } from '@/commands/config.js';
import { createInProcessConnector } from '@/commands/connect.js';
import { replayCommand, replayEvents, replayViewEvents } from '@/commands/replay.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { isReplayRunFinished } from '@/render/types.js';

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

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, canonical(nested)]),
  );
}

function digest(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

async function appendEvents(
  env: Readonly<Record<string, string>>,
  sessionId: string,
  events: readonly SessionEvent[],
): Promise<void> {
  const runtime = openProcess({ home: readConfig(env).home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    try {
      await openSessionLog({ store: workspace.events, sessionId }).append(events);
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

const CODES = (events: readonly AgentEvent[]): readonly string[] =>
  events.flatMap((event) => ('code' in event && event.code !== undefined ? [event.code] : []));

describe('从日志重建一次运行', () => {
  it('replay 追加的终态以对象身份标记全局收场语义', () => {
    const views = replayViewEvents([
      record(1, { type: 'session.started', sessionId: 'session' }),
      record(2, { type: 'run.model', runId: 'actual-run', model: 'synthetic-model' }),
    ]);
    const terminal = views[views.length - 1];

    expect(terminal?.kind).toBe('run-finished');
    expect(terminal?.kind === 'run-finished' && isReplayRunFinished(terminal)).toBe(true);
    expect(terminal?.kind === 'run-finished' ? terminal.summary.turns : undefined).toBe(2);
  });

  it('持久回放从 run.model 恢复真实运行归属，重复 callId 不串线', () => {
    const records = [
      record(1, { type: 'session.started', sessionId: 'session' }),
      record(2, {
        type: 'session.notice',
        level: 'info',
        message: '伪造边界',
        code: 'topos.replay.run.model',
      }),
      record(3, { type: 'extension', extType: 'synthetic.boundary', payload: {} }),
      record(4, { type: 'run.model', runId: 'actual-a', model: 'synthetic-model' }),
      record(5, {
        type: 'assistant.message',
        toolCalls: [{ callId: 'shared-call', name: 'synthetic.tool' }],
      }),
      record(6, { type: 'tool.result', callId: 'shared-call', name: 'synthetic.tool', output: '' }),
      record(7, { type: 'run.model', runId: 'actual-b', model: 'synthetic-model' }),
      record(8, {
        type: 'assistant.message',
        toolCalls: [{ callId: 'shared-call', name: 'synthetic.tool' }],
      }),
      record(9, { type: 'tool.result', callId: 'shared-call', name: 'synthetic.tool', output: '' }),
    ] satisfies readonly StoredRecord<SessionEvent>[];

    expect(
      replayViewEvents(records, {
        projectExtension: (event) =>
          event.extType === 'synthetic.boundary'
            ? [
                {
                  type: 'notice',
                  level: 'info',
                  message: '伪造投影边界',
                  code: 'topos.replay.run.model',
                },
              ]
            : undefined,
      }).flatMap((event) =>
        event.kind === 'tool-started' || event.kind === 'tool-finished'
          ? [`${event.runId}:${event.callId}`]
          : [],
      ),
    ).toEqual([
      'actual-a:shared-call',
      'actual-a:shared-call',
      'actual-b:shared-call',
      'actual-b:shared-call',
    ]);
  });

  it('真实 replay 命令消费持久展示回执，不输出 raw tool id 或回执通知', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'default'], capture().io, { env });
    const sessionId = 'synthetic-presentation';
    const owner = 'synthetic.owner';
    const toolName = 'synthetic.tool';
    const callId = 'synthetic-call';
    const uiPresentation = { title: 'Synthetic title', tone: 'neutral', icon: 'spark' };
    const assistant: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId, name: toolName, input: { query: 'safe summary' } }],
    };
    const targetDigest = digest(assistant);
    const descriptorDigest = digest({ owner, toolName, uiPresentation });
    await appendEvents(env, sessionId, [
      { type: 'session.started', sessionId },
      { type: 'run.model', runId: 'actual-run', model: 'synthetic-model' },
      assistant,
      {
        type: 'extension',
        extType: 'topos.presentation.pending',
        payload: {
          type: 'topos.presentation.pending',
          targetDigest,
          calls: [{ callId, toolName, owner, uiPresentation, descriptorDigest }],
        },
      },
      {
        type: 'extension',
        extType: 'topos.presentation.materialized',
        payload: toolPresentationReceiptPayload({
          callId,
          toolName,
          owner,
          uiPresentation,
          descriptorDigest,
          targetSeq: 3,
          targetDigest,
        }),
      },
      {
        type: 'extension',
        extType: 'topos.presentation.completed',
        payload: { type: 'topos.presentation.completed', pendingSeq: 4 },
      },
      { type: 'tool.result', callId, name: toolName, output: 'done' },
    ]);

    const shell = capture();
    expect(await replayCommand(sessionId, { io: shell.io, env })).toBe(EXIT_CODES.OK);
    const output = shell.out.join('\n');
    expect(output).not.toContain(toolName);
    expect(output).not.toContain('topos.presentation.materialized');
    expect(output.split(uiPresentation.title)).toHaveLength(2);
  });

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
      {
        type: 'tool.finished',
        callId: 'c1',
        kind: 'other',
        name: 'Read',
        status: 'error',
        error: { code: 'TOOL_FAILED', message: '', retryable: false },
      },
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
      {
        type: 'member.wakeup',
        text: '成员回报',
        member: 'm',
        workItemId: 'w-1',
        status: 'completed',
      },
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

/**
 * **历史里的子代理报告，命令行这一路也得打得出来。**
 *
 * `core/session/replay.ts` 从前把这条会话事件扔进 `default` 分支、降级成一条通用
 * notice，于是 `topos replay` 至少还打得出一行；投影规则落地之后它成了一条真的
 * `subagent.report` 协议事件，而 `view/translate.ts` 一个子代理分支都没有——翻译返回
 * `undefined`，上面那个循环跳过，**一个字都不打**。桌面端点开同一段历史看得见那张卡。
 *
 * 那正是 `replay.ts` 文件头警告过的那种分歧：两个宿主对同一段历史给出不同的呈现，
 * 而分歧只在有人同时用了两个宿主时才暴露。
 *
 * 这一份走的是**真链路**：真工作区、真会话日志、真的 `replayCommand`，中间一个替身
 * 都没有。只断翻译函数的话，"分支写了但没接上"这种形态照样绿。
 */
describe('历史里的子代理报告', () => {
  const CONCLUSION = '三家里最便宜的是甲。';

  /** 往一条真会话日志上追加一条记录——形状与插件那侧落盘的一字不差。 */
  async function append(
    env: Readonly<Record<string, string>>,
    sessionId: string,
    event: SessionEvent,
  ): Promise<void> {
    const runtime = openProcess({ home: readConfig(env).home, env });
    try {
      const workspace = await openWorkspace(runtime, {
        userId: 'local',
        workspaceId: 'default',
        createIfMissing: false,
      });
      try {
        await openSessionLog({ store: workspace.events, sessionId }).append([event]);
      } finally {
        workspace.dispose();
      }
    } finally {
      runtime.dispose();
    }
  }

  it('插件封存的展示经真实 CLI 重放：取标准等价呈现输出完整持久正文', async () => {
    const env = home().env();
    await runCli(['ws', 'new', 'default'], capture().io, { env });
    const displayText = '**Agent A**\n\nPORTABLE_REPLY_482';
    await append(env, 'sealed-parent', {
      type: 'extension',
      extType: 'plugin.p_Zml4dHVyZQ.result',
      payload: { text: 'MODEL_WRAPPER' },
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'message',
          role: 'user',
          content: [{ kind: 'text', text: 'MODEL_WRAPPER' }],
        },
      },
      uiPresentation: {
        version: 1,
        kind: 'agent-events',
        events: [
          {
            type: '$unknown',
            unknownType: 'plugin.p_Zml4dHVyZQ.private',
            payload: { text: 'PRIVATE_FRAME' },
          },
        ],
        runId: 'turn-1',
        portable: [
          { type: 'message.delta', messageId: 'm', channel: 'answer', text: displayText },
          { type: 'message.end', messageId: 'm', channel: 'answer' },
        ],
      },
    });
    const shell = capture();
    expect(await replayCommand('sealed-parent', { io: shell.io, env })).toBe(EXIT_CODES.OK);
    // 终端取封存的标准等价呈现：插件私有帧与模型包裹文本都不出现。
    expect(shell.out.join('\n')).toContain(displayText);
    expect(shell.out.join('\n')).not.toContain('MODEL_WRAPPER');
    expect(shell.out.join('\n')).not.toContain('PRIVATE_FRAME');
  });

  it('报告正文进重放的输出——补这条分支之前它整段消失', async () => {
    const env = home().env();
    await recordSession(env, 'sess-sub');
    await append(env, 'sess-sub', {
      type: 'subagent.report',
      text: CONCLUSION,
      subagentId: 'e3c80b25-52c0-49c6-a55b-45bd7c0750b9',
      status: 'completed',
    });

    const shell = capture();
    const code = await replayCommand('sess-sub', { io: shell.io, env });

    expect(code).toBe(EXIT_CODES.OK);
    expect(shell.out.join('\n')).toContain(CONCLUSION);
  });
});
