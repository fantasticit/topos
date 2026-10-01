/**
 * 插件贡献的斜杠命令与技能名单：**真的接到了持续会话的命令表里**（Wire 一跳）。
 *
 * 这一跳之前的状态：`composeSlashCommands` 与 `ReplLoopDeps.pluginCommands` 都已
 * 落地，但 `run.ts` 那次 `runReplLoop({...})` 从不递 `pluginCommands`——插件贡献的
 * 命令因此在命令行上一条都不会出现，且不会有任何一处报错（与 CLAUDE.md 记着的
 * `orphanJobsOf` 同一种事故形态）。本文件断的是"插件命令真的能被敲出来、真的
 * 展开成一次普通输入送进了会话"，不是"某个函数被调了"。
 *
 * 直接调 `runCommand`（不经 `runCli` → `dispatch`）：生产接线的最后一段——把
 * `bootCliKernelPlugins` 装出来的命令贡献接到 `RunCommandDeps.pluginCommands` 上——
 * 落在 `commands/repl-session.ts` 与 `commands/runtime-plugins.ts`，这两个文件此刻
 * 由另一个 agent 在改，不归本次改动。这里验的是 `RunCommandDeps.pluginCommands` →
 * `runReplLoop` 这一段：只要装配点把命令表递进来，`run.ts` 必须让它真的生效。
 */
import { Readable, Writable } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import { runCommand, type RunCommandDeps } from '@/commands/run.js';
import { createScriptedConnector } from '@/commands/connect.js';
import { ENV_KEYS } from '@/commands/config.js';
import type { RunArgs } from '@/commands/args.js';
import type { RunBody } from '@/commands/serve.js';
import type { SlashCompositionRequest } from '@/repl/commands.js';

import { FAKE_USAGE, fakeReplSession, type FakeReplSession } from '../fixtures/repl-session.js';

const ENV = {
  [ENV_KEYS.baseUrl]: 'http://127.0.0.1:11434/v1',
  [ENV_KEYS.apiKey]: 'test-key',
  [ENV_KEYS.model]: 'test-model',
} as const;

const finisher: RunBody = async () => ({ status: 'ok', usage: FAKE_USAGE });

/** 一个只吞不认的可写流：持续会话在没有界面时会把提示串往这上面写。 */
function sink(): Writable {
  return new Writable({
    write(_chunk, _encoding, done): void {
      done();
    },
  });
}

/** 一批可回收的临时资源，用完即清。 */
const disposals: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposals.splice(0)) {
    dispose();
  }
});

const REPL_ARGS: RunArgs = {
  kind: 'run',
  prompt: undefined,
  promptFile: undefined,
  json: false,
  interactive: true,
  maxTurns: undefined,
  sessionId: undefined,
  transport: 'inproc',
};

const ONE_SHOT_ARGS: RunArgs = {
  ...REPL_ARGS,
  prompt: '/ping 你好',
};

/** 一个 `send` 型插件命令：`/ping <参数>` 展开成「pong <参数>」再当普通输入发出去。 */
const PING_SOURCE: SlashCompositionRequest['sources'][number] = {
  pluginId: 'demo-plugin',
  commands: [
    {
      name: 'ping',
      summary: '回声测试',
      action: { kind: 'send', template: 'pong {args}' },
    },
  ],
};

interface Attempt {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
  readonly session: FakeReplSession;
}

async function attempt(
  args: RunArgs,
  options: {
    readonly lines?: readonly string[];
    readonly pluginCommands?: SlashCompositionRequest;
    /**
     * 挂在**会话**上的那份命令表——`openReplSession` 真身就是这么交出来的
     * （插件按进程只装一次，装完把贡献挂在它返回的会话上）。
     */
    readonly sessionPluginCommands?: SlashCompositionRequest;
  } = {},
): Promise<Attempt> {
  const out: string[] = [];
  const err: string[] = [];
  const base = fakeReplSession();
  const session =
    options.sessionPluginCommands === undefined
      ? base
      : Object.assign(base, { pluginCommands: options.sessionPluginCommands });
  const stdin = Readable.from((options.lines ?? []).map((line) => `${line}\n`));

  const deps: RunCommandDeps = {
    io: { out: (t) => out.push(t), err: (t) => err.push(t) },
    env: ENV,
    connect: createScriptedConnector(finisher),
    isTty: true,
    ...(options.pluginCommands === undefined ? {} : { pluginCommands: options.pluginCommands }),
    repl: {
      openSession: () => Promise.resolve(session),
      stdin,
      stdout: sink(),
    },
  };
  const code = await runCommand(args, deps);
  return { code, out, err, session };
}

describe('持续会话真的把插件命令接住了', () => {
  /**
   * **这一跳此前没有任何用例守着。**
   *
   * 产线上没有人往 `RunCommandDeps.pluginCommands` 里塞东西——`dispatch.ts` 那次
   * `runCommand(...)` 从不递它。真身挂在 `openReplSession` 交出来的**会话**上
   * （插件按进程只装一次，`bootCliKernelPlugins` 明写着这一条，下游再装一次会因
   * 全局注册重名当场抛）。所以 `run.ts` 必须从会话上把它取下来。
   *
   * 不取的现象是：命令行上插件命令一条都不出现，**而且没有任何一处报错**——
   * 与这条链从未接过一模一样。
   */
  it('会话自己带着命令表（产线形态）：run.ts 取得下来，不必由调用方再递一遍', async () => {
    const result = await attempt(REPL_ARGS, {
      lines: ['/ping 你好'],
      sessionPluginCommands: { sources: [PING_SOURCE], reservedNames: [] },
    });

    expect(result.session.prompts).toEqual(['pong 你好']);
    expect(result.code).toBe(0);
  });

  /**
   * 两个来源都在时**会话优先**：它是真的装过插件的那一个，而 `deps` 那一格是给
   * 自带 `openSession` 的嵌入方留的后路。反过来（`deps` 压过会话）的后果是
   * 一个陈旧的命令表盖掉本进程真实装出来的那份。
   */
  it('两个来源都在时以会话为准', async () => {
    const result = await attempt(REPL_ARGS, {
      lines: ['/ping 你好'],
      sessionPluginCommands: { sources: [PING_SOURCE], reservedNames: [] },
      pluginCommands: { sources: [], reservedNames: [] },
    });

    expect(result.session.prompts).toEqual(['pong 你好']);
  });

  it('给了插件命令表：/ping 展开成 send 模板，落进这一轮真正发给模型的那句话', async () => {
    const result = await attempt(REPL_ARGS, {
      lines: ['/ping 你好'],
      pluginCommands: { sources: [PING_SOURCE], reservedNames: [] },
    });

    // 断的是"这一轮真正发给模型的那句话"，不是命令行上打印的哪一行文案：
    // `fakeReplSession.prompts` 记的正是 `beginTurn` 收到的 `prompt`，
    // 而斜杠命令本身按铁律**不该**出现在这个数组里（见 fixture 文件头）。
    expect(result.session.prompts).toEqual(['pong 你好']);
    expect(result.code).toBe(0);
  });

  it('不给插件命令表：同一条 /ping 认不出来，原样当普通输入发出去——不是本次改动的回归', async () => {
    const result = await attempt(REPL_ARGS, { lines: ['/ping 你好'] });

    // 没有装配点喂命令表时，`/ping` 走的是"未注册的斜杠输入"那条路，
    // 原样（含斜杠）当普通话发给模型——这条分支在改动之前就是这样，必须原样保留。
    expect(result.session.prompts).toEqual(['/ping 你好']);
  });

  it('插件命令与其它能力的保留名撞名：装不上的那条经 `composed.rejected` 说给用户听', async () => {
    const result = await attempt(REPL_ARGS, {
      lines: [],
      pluginCommands: { sources: [PING_SOURCE], reservedNames: ['ping'] },
    });

    // 断的是"提供方与撞车的名字有没有被指名"，不是三段式文案本身怎么写——
    // 那句话的具体措辞归 core 的 `composeSlashCommands` 所有，命令行不该重复守它。
    expect(result.out.join('\n')).toContain('demo-plugin');
    expect(result.out.join('\n')).toContain('ping');
  });

  it('一次性任务（给了 prompt）不解析斜杠命令：这是刻意的分岔，不是遗漏', async () => {
    // 即便装配点递了插件命令表，一次性路径也从不触达 `resolveInput`——
    // `/ping 你好` 原样、未展开地作为这次任务的 prompt 交给模型。
    const result = await attempt(ONE_SHOT_ARGS, {
      pluginCommands: { sources: [PING_SOURCE], reservedNames: [] },
    });

    // 一次性路径不经过 `ReplSession.beginTurn`，因此 `session.prompts` 必须仍是空的
    // ——这是"持续会话从未被开启"的结构性证据，不是猜它没被解析。
    expect(result.session.prompts).toEqual([]);
    expect(result.code).toBe(0);
  });
});
