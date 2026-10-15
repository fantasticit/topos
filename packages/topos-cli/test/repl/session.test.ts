/**
 * 持续会话的运行侧（tasks 1.1 / 1.3 / 1.4 / 2.1 / 2.4）。
 *
 * 这里跑的是**真的组合根**：真目录、真会话日志、真提示词装配、真投影。替身只有一处
 * ——模型端点。理由与 `run-index.test.ts` 相同：本节要验的恰恰是"那些东西真的被接上了"，
 * 而"第二轮看得见第一轮"这件事，打桩打到会话层就永远验不出来。
 *
 * **上下文延续不靠"调了两次没报错"来验。** 假端点把每次收到的请求原样留着，
 * 断言直接落在第二轮请求的模型历史上：第一轮的问、第一轮的答，两条都得在里面。
 */
import { openSessionLog, SYSTEM_CONFIG_KEY } from '@topos/core';
import type { ModelMessage, ModelStreamChunk, TransportRequest } from '@topos/core';
import { runContribution, type PluginRunContext } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { afterEach, describe, expect, it } from 'vitest';

import { ENV_KEYS, readConfig } from '@/commands/config.js';
import { openReplSession } from '@/commands/repl-session.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { runReplLoop } from '@/repl/loop.js';
import type { SlashCompositionRequest } from '@/repl/commands.js';
import type { ReadLine, ReplSession } from '@/repl/types.js';

import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';
import type { FakeModel, ModelTurn, TempHome } from '../fixtures/agent-home.js';

const FIXED_TS = 1_700_000_000_000;
const SILENT = { out: () => undefined, err: () => undefined };

const homes: TempHome[] = [];
const sessions: ReplSession[] = [];

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.dispose();
  }
  await Promise.all(homes.splice(0).map((each) => each.cleanup()));
});

/** 按脚本喂输入，喂完即输入结束（EOF）。 */
function scripted(lines: readonly string[]): ReadLine {
  let cursor = 0;
  return async () => {
    const line = lines[cursor];
    cursor += 1;
    return line;
  };
}

function textOf(messages: readonly ModelMessage[], role: string): string {
  return messages
    .filter((message) => message.role === role)
    .flatMap((message) => message.content)
    .map((block) => (block.kind === 'text' ? block.text : ''))
    .join('\n');
}

interface Conversation {
  readonly model: FakeModel;
  readonly session: ReplSession;
  readonly env: Readonly<Record<string, string>>;
  readonly out: string[];
}

/** 造一个临时 `AGENT_HOME`，用例结束时清掉。 */
function home(): TempHome {
  const made = makeHome();
  homes.push(made);
  return made;
}

async function plantChatDefaults(temp: TempHome): Promise<void> {
  const env = temp.env();
  const runtime = openProcess({ home: readConfig(env).home, env });
  try {
    await runtime.docs.write(
      SYSTEM_CONFIG_KEY,
      JSON.stringify({
        version: 2,
        workspaces: [],
        models: {
          currentId: 'p1',
          bindings: {},
          channels: [
            {
              id: 'c1',
              displayName: '测试渠道',
              protocol: 'openai-compatible',
              baseUrl: 'http://127.0.0.1:9',
              auth: 'bearer',
            },
          ],
          channelSecrets: { c1: 'test-key' },
          profiles: [
            {
              id: 'p1',
              channelId: 'c1',
              displayName: '默认配置',
              remoteModelId: 'test-model',
              purpose: 'chat',
              inputModalities: ['text'],
              outputModalities: ['text'],
              defaults: {
                purpose: 'chat',
                temperature: 0.2,
                topP: 0.8,
                maxOutputTokens: 4096,
              },
              contextWindow: 128_000,
              fillUsage: [],
            },
          ],
        },
      }),
    );
  } finally {
    runtime.dispose();
  }
}

/** 跑一整场对话：真运行时 + 假端点，输入按脚本喂进去。 */
async function converse(
  lines: readonly string[],
  turns: readonly ModelTurn[],
  options: {
    readonly sessionId?: string;
    readonly temp?: TempHome;
    readonly pluginCommands?: SlashCompositionRequest;
    readonly pluginContributions?: ReturnType<typeof createPluginContributionRegistry>;
  } = {},
): Promise<Conversation> {
  const temp = options.temp ?? home();
  const env = temp.env();
  const model = fakeModel(turns);
  const session = await openReplSession({
    env,
    sessionId: options.sessionId ?? 'sess-repl',
    now: () => FIXED_TS,
    modelTransport: model,
    ...(options.pluginContributions === undefined
      ? {}
      : { pluginContributions: options.pluginContributions }),
  });
  sessions.push(session);
  const out: string[] = [];
  await runReplLoop({
    io: { out: (text) => out.push(text), err: SILENT.err },
    readLine: scripted(lines),
    session,
    now: () => FIXED_TS,
    ...(options.pluginCommands === undefined ? {} : { pluginCommands: options.pluginCommands }),
  });
  return { model, session, env, out };
}

/** 把一条会话日志的全部记录取回来（与 `topos replay` 走同一个入口）。 */
async function logTextOf(
  env: Readonly<Record<string, string>>,
  sessionId: string,
): Promise<string> {
  const runtime = openProcess({ home: readConfig(env).home, env });
  try {
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'default',
      createIfMissing: false,
    });
    try {
      const log = openSessionLog({ store: workspace.events, sessionId });
      return JSON.stringify(await log.records());
    } finally {
      workspace.dispose();
    }
  } finally {
    runtime.dispose();
  }
}

describe('上下文在轮次之间延续（tasks 1.1，spec 场景）', () => {
  it('第二轮的模型历史里有第一轮的问，也有第一轮的答', async () => {
    const { model } = await converse(
      ['我最喜欢的颜色是蓝色', '我刚才说的颜色是什么'],
      [saysTurn('记住了，是蓝色'), saysTurn('你说的是蓝色')],
    );

    expect(model.requests).toHaveLength(2);
    const second = model.requests[1]?.messages ?? [];
    // 用户不必重复交代：第一轮的两句话都在第二轮的请求里。
    expect(textOf(second, 'user')).toContain('我最喜欢的颜色是蓝色');
    expect(textOf(second, 'assistant')).toContain('记住了，是蓝色');
  });

  it('第一轮的请求里当然没有第二轮的话——历史是长出来的，不是拼出来的', async () => {
    const { model } = await converse(['第一句', '第二句'], [saysTurn('答一'), saysTurn('答二')]);

    expect(textOf(model.requests[0]?.messages ?? [], 'user')).not.toContain('第二句');
    expect(textOf(model.requests[1]?.messages ?? [], 'user')).toContain('第二句');
  });
});

describe('每轮结束释放该轮的运行上下文（tasks 1.3，spec 场景）', () => {
  it('连跑十二轮之后，开出去的运行一个不剩地被释放了', async () => {
    const lines = Array.from({ length: 12 }, (_, index) => `第 ${index + 1} 句`);
    const { session } = await converse(lines, [saysTurn('好')]);

    // 差值即悬着的运行上下文数——组合根让上层不持有下层，因此它不会在别处显形。
    expect(session.ledger.runsOpened).toBe(12);
    expect(session.ledger.runsReleased).toBe(12);
  });

  it('会话层与工作区层跨轮复用，不被反复重建（tasks 1.4）', async () => {
    const lines = Array.from({ length: 12 }, (_, index) => `第 ${index + 1} 句`);
    const { session } = await converse(lines, [saysTurn('好')]);

    expect(session.ledger.sessionsOpened).toBe(1);
    expect(session.ledger.workspacesOpened).toBe(1);
  });

  it('一轮里的运行上下文数不随轮数长大：第十二轮的历史长了，账没长', async () => {
    const lines = Array.from({ length: 12 }, (_, index) => `第 ${index + 1} 句`);
    const { model, session } = await converse(lines, [saysTurn('好')]);
    const first = model.requests[0]?.messages.length ?? 0;
    const last = model.requests[11]?.messages.length ?? 0;

    // 历史确实在长（这才叫持续会话），而未释放的运行数恒为零。
    expect(last).toBeGreaterThan(first);
    expect(session.ledger.runsOpened - session.ledger.runsReleased).toBe(0);
  });
});

describe('斜杠命令不进模型历史、不写会话日志（tasks 2.1，spec 场景）', () => {
  it('`/help` 既不在模型请求里，也不在会话日志里', async () => {
    const { model, env } = await converse(['/help', '你好'], [saysTurn('你好呀')], {
      sessionId: 'sess-slash',
    });

    // 只发生了一次模型调用：斜杠命令压根没起运行。
    expect(model.requests).toHaveLength(1);
    expect(JSON.stringify(model.requests[0]?.messages ?? [])).not.toContain('/help');
    expect(await logTextOf(env, 'sess-slash')).not.toContain('/help');
  });

  it('插件命令展开后的那段话进历史与日志，命令本身两处都没有（tasks 8.2）', async () => {
    const { model, env } = await converse(['/acme_reader 拓扑斯'], [saysTurn('查到了')], {
      sessionId: 'sess-plugin-cmd',
      pluginCommands: {
        sources: [
          {
            pluginId: 'acme-reader',
            commands: [
              {
                name: 'acme_reader',
                summary: '在资料中检索',
                action: { kind: 'send', template: '检索：{args}' },
              },
            ],
          },
        ],
        reservedNames: [],
      },
    });

    // 展开出来的是一次普通用户输入：它**本来就该**进历史、该写日志。
    expect(textOf(model.requests[0]?.messages ?? [], 'user')).toContain('检索：拓扑斯');
    const log = await logTextOf(env, 'sess-plugin-cmd');
    expect(log).toContain('检索：拓扑斯');
    // 被拦下的是命令那一行本身：模型请求与会话日志里都不该有它。
    expect(JSON.stringify(model.requests[0]?.messages ?? [])).not.toContain('/acme_reader');
    expect(log).not.toContain('/acme_reader');
  });

  it('未注册的斜杠输入按普通输入发给模型——它不是命令，也不该被吞掉（tasks 2.9）', async () => {
    const { model, out } = await converse(['/nope 这是什么', ''], [saysTurn('不知道')]);

    expect(textOf(model.requests[0]?.messages ?? [], 'user')).toContain('/nope 这是什么');
    // 界面明示它被当成了什么：静默是这里唯一不可接受的处置。
    expect(out.join('\n')).toContain('/nope');
    expect(out.join('\n')).toContain('普通输入');
  });
});

describe('`/new` 与 `/clear` 是两件事，差别落在模型历史上（tasks 2.4，spec 场景）', () => {
  it('`/new` 之后模型看不见此前说过的话', async () => {
    const { model, session } = await converse(
      ['我最喜欢的颜色是蓝色', '/new', '我刚才说的颜色是什么'],
      [saysTurn('记住了，是蓝色'), saysTurn('你没说过')],
      { sessionId: 'sess-new' },
    );

    expect(model.requests).toHaveLength(2);
    expect(textOf(model.requests[1]?.messages ?? [], 'user')).not.toContain('蓝色');
    // 换的只有会话：工作区没动过，进程层更没动。
    expect(session.ledger.sessionsOpened).toBe(2);
    expect(session.ledger.workspacesOpened).toBe(1);
  });

  it('`/clear` 之后模型仍然看得见此前说过的话——它只清屏', async () => {
    const { model, session } = await converse(
      ['我最喜欢的颜色是蓝色', '/clear', '我刚才说的颜色是什么'],
      [saysTurn('记住了，是蓝色'), saysTurn('你说的是蓝色')],
      { sessionId: 'sess-clear' },
    );

    expect(textOf(model.requests[1]?.messages ?? [], 'user')).toContain('蓝色');
    expect(session.ledger.sessionsOpened).toBe(1);
  });

  it('两条命令换来的会话标识：`/new` 换了，`/clear` 没换', async () => {
    const renewed = await converse(['/new'], [saysTurn('好')], { sessionId: 'sess-a' });
    const cleared = await converse(['/clear'], [saysTurn('好')], { sessionId: 'sess-b' });

    expect(renewed.session.sessionId).not.toBe('sess-a');
    expect(cleared.session.sessionId).toBe('sess-b');
  });
});

describe('`/model` 与 `/ws` 落在真的运行时上（tasks 2.5 / 2.7）', () => {
  it('`/model` 换掉的是下一轮真的发给端点的那个模型名', async () => {
    const temp = home();
    await plantChatDefaults(temp);
    const { model } = await converse(['一', '/model model-b', '二'], [saysTurn('好')], { temp });

    // 端点收到的模型名，不是我们自己记的一份状态。
    expect(model.requests[0]?.model).toBe('test-model');
    expect(model.requests[1]?.model).toBe('model-b');
    expect(model.requests[0]).toMatchObject({
      temperature: 0.2,
      topP: 0.8,
      maxOutputTokens: 4096,
    });
    expect(model.requests[1]?.temperature).toBeUndefined();
    expect(model.requests[1]?.topP).toBeUndefined();
    expect(model.requests[1]?.maxOutputTokens).toBeUndefined();
  });

  it('`/model` 切换时上下文窗口与模型名取同一份快照，切回档案模型才恢复', async () => {
    const temp = home();
    await plantChatDefaults(temp);
    const seen: PluginRunContext[] = [];
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/model-snapshot', version: '1.0.0', generation: 1 },
      'run',
      'capture',
      runContribution({
        materialize(context) {
          seen.push(context);
          return {};
        },
      }),
    );

    await converse(['一', '/model model-b', '二', '/model test-model', '三'], [saysTurn('好')], {
      temp,
      pluginContributions: registry,
    });

    expect(seen.map((context) => context.model.contextWindowTokens)).toEqual([
      128_000,
      undefined,
      128_000,
    ]);
  });

  it('`/ws` 列出的是真实存在的工作区，并标出当前这个', async () => {
    const temp = home();
    // 先在同一个 AGENT_HOME 上建出第二个工作区，`/ws` 才有的可列。
    const runtime = openProcess({ home: readConfig(temp.env()).home, env: temp.env() });
    const other = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'other',
      createIfMissing: true,
    });
    other.dispose();
    runtime.dispose();

    const { out } = await converse(['/ws'], [saysTurn('好')], { temp });

    expect(out).toContain('* default');
    expect(out).toContain('  other');
  });

  it('`/ws <标识>` 切过去：工作区换了、会话新开了，下一轮照样跑得起来', async () => {
    const temp = home();
    const runtime = openProcess({ home: readConfig(temp.env()).home, env: temp.env() });
    const other = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'other',
      createIfMissing: true,
    });
    other.dispose();
    runtime.dispose();

    const { session } = await converse(['一', '/ws other', '二'], [saysTurn('好')], { temp });

    expect(session.workspaceId).toBe('other');
    expect(session.ledger.workspacesOpened).toBe(2);
    // 两轮都真的跑了：切工作区不是把会话弄坏，是把它挪到新工作区下重开。
    expect(session.ledger.runsOpened).toBe(2);
    expect(session.ledger.runsReleased).toBe(2);
  });

  it('切到一个不存在的工作区时如实报失败，当前工作区一动不动', async () => {
    const { session, out } = await converse(['/ws 根本没有这个'], [saysTurn('好')]);

    // 允许切到不存在的 id，等于把一次拼写错误存成持久的默认值。
    expect(session.workspaceId).toBe('default');
    expect(out.join('\n')).toContain('切换失败');
  });
});

/**
 * 中断只掐当前轮（tasks 4.1 / 4.3，spec「中断后可继续对话」）。
 *
 * 跑在**真组合根**上，且断言落在两处真东西上：这一轮的终态是"被中止"，
 * 而**下一轮的模型历史里仍然有上一轮说过的话**。后者才是"会话与历史保留"的
 * 唯一硬证据——只看"没崩"的话，一个把整场对话清掉再重开的实现照样能过。
 */
describe('中断只结束当前轮（tasks 4.1）', () => {
  /** 第一轮卡住等中止，之后的轮次正常作答。 */
  function blockingModel(): FakeModel & { readonly started: Promise<void> } {
    const requests: TransportRequest[] = [];
    let announce: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      announce = resolve;
    });
    return {
      id: 'blocking-endpoint',
      requests,
      started,
      async *stream(request, context): AsyncIterable<ModelStreamChunk> {
        requests.push(request);
        if (requests.length > 1) {
          yield* saysTurn('第二轮答好了');
          return;
        }
        announce?.();
        // 等中止信号。**不自己设超时**：这条用例要验的就是"中断真的传到了这里"，
        // 加一个超时兜底，它会在中断没接上的时候照样变绿。
        await new Promise<void>((resolve) => {
          if (context.signal?.aborted === true) {
            resolve();
            return;
          }
          context.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        throw new Error('运行已被中止');
      },
    };
  }

  it('第一轮被中止后，第二轮仍看得见第一轮说过的话', async () => {
    const temp = home();
    const model = blockingModel();
    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-interrupt',
      now: () => FIXED_TS,
      modelTransport: model,
    });
    sessions.push(session);
    const handlers = new Set<() => void>();
    const outcomes: string[] = [];

    void model.started.then(() => {
      for (const handler of handlers) {
        handler();
      }
    });
    const code = await runReplLoop({
      io: SILENT,
      readLine: scripted(['第一句', '第二句']),
      session,
      now: () => FIXED_TS,
      interrupt: {
        subscribe(handler) {
          handlers.add(handler);
          return () => handlers.delete(handler);
        },
      },
      onEvent: (event) => {
        if (event.kind === 'run-finished') {
          outcomes.push(event.outcome);
        }
      },
    });

    // 第一轮以「被中止」收尾，第二轮照常跑完——中断掐的只是那一轮。
    expect(outcomes).toEqual(['interrupted', 'ok']);
    expect(model.requests).toHaveLength(2);
    expect(textOf(model.requests[1]?.messages ?? [], 'user')).toContain('第一句');
    // 两轮的运行上下文都释放了：被中止的那一轮也不许悬着。
    expect(session.ledger.runsOpened).toBe(2);
    expect(session.ledger.runsReleased).toBe(2);
    expect(code).toBe(EXIT_CODES.OK);
  }, 30_000);

  it('中断的是运行，不是会话——会话层与工作区层一次都没被重建', async () => {
    const temp = home();
    const model = blockingModel();
    const session = await openReplSession({
      env: temp.env(),
      sessionId: 'sess-interrupt-2',
      now: () => FIXED_TS,
      modelTransport: model,
    });
    sessions.push(session);
    const handlers = new Set<() => void>();
    void model.started.then(() => {
      for (const handler of handlers) {
        handler();
      }
    });

    await runReplLoop({
      io: SILENT,
      readLine: scripted(['第一句', '第二句']),
      session,
      now: () => FIXED_TS,
      interrupt: {
        subscribe(handler) {
          handlers.add(handler);
          return () => handlers.delete(handler);
        },
      },
    });

    expect(session.ledger.sessionsOpened).toBe(1);
    expect(session.ledger.workspacesOpened).toBe(1);
    expect(session.sessionId).toBe('sess-interrupt-2');
  }, 30_000);
});

describe('装配缺省（不注入传输层、不注入时钟）', () => {
  it('不注入传输层时，模型名取自端点配置——端点由配置决定，本包不猜', async () => {
    const temp = home();
    const session = await openReplSession({ env: temp.env() });
    sessions.push(session);

    expect(session.modelName).toBe('test-model');
    expect(session.sessionId).toContain('session-');
  });

  it('端点缺席不影响开会话，只有真跑起来那一轮才会被拒——且它不结束整场对话', async () => {
    const temp = home();
    const env = {
      ...temp.env(),
      [ENV_KEYS.baseUrl]: '',
      [ENV_KEYS.apiKey]: '',
      [ENV_KEYS.model]: '',
    };
    const session = await openReplSession({ env, sessionId: 'sess-no-endpoint' });
    sessions.push(session);
    const out: string[] = [];

    const code = await runReplLoop({
      io: { out: (text) => out.push(text), err: SILENT.err },
      readLine: scripted(['干活', '再干一次']),
      session,
    });

    // 两轮都开了运行、也都释放了：被拒的是模型调用，不是运行本身。
    expect(session.ledger.runsOpened).toBe(2);
    expect(session.ledger.runsReleased).toBe(2);
    expect(code).toBe(EXIT_CODES.OK);
  });
});
