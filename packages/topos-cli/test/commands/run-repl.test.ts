/**
 * 命令入口上的那个分岔（tasks 1.5，spec「一次性形态不受影响」）。
 *
 * 只有一处分岔，判据只有两条：**有没有给任务**、**有没有人可对话**。
 *
 * 给了任务 → 一次性形态，退出码一个字不变（那是脚本判负的依据）。
 * 没给任务且连着终端 → 持续会话。没给任务也没人可对话 → 仍是参数错误：
 * 持续会话总得有个输入端，而管道对面按不了回车。
 */
import { Readable, Writable } from 'node:stream';

import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeHome, type TempHome } from '@test/fixtures/agent-home.js';

let testHome: TempHome;
beforeEach(() => {
  testHome = makeHome();
});
afterEach(async () => {
  await testHome.cleanup();
});

import { runCli } from '@/cli.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createScriptedConnector } from '@/commands/connect.js';
import type { RunBody } from '@/commands/serve.js';
import type { ReplSessionOptions } from '@/repl/types.js';

import { FAKE_USAGE, fakeReplSession, type FakeReplSession } from '../fixtures/repl-session.js';
import { fakeReplUi, type FakeReplUi } from '../fixtures/repl-ui.js';

const ENV = {
  [ENV_KEYS.baseUrl]: 'http://127.0.0.1:11434/v1',
  [ENV_KEYS.apiKey]: 'test-key',
  [ENV_KEYS.model]: 'test-model',
  TOPOS_ASCII: '1',
} as const;

const finisher: RunBody = async () => ({ status: 'ok', usage: FAKE_USAGE });
const capped: RunBody = async () => ({ status: 'max_turns', usage: FAKE_USAGE });

function sink(): Writable {
  return new Writable({
    write(_chunk, _encoding, done): void {
      done();
    },
  });
}

interface Attempt {
  readonly code: number;
  readonly out: string[];
  readonly err: string[];
  /** 持续会话被开了几次。**给了任务时它必须是 0**。 */
  readonly opened: number;
  readonly session: FakeReplSession;
  readonly seen: readonly ReplSessionOptions[];
  /** 界面宿主（注入时才有）。**没注入就是没界面**，走的是按行读那条路。 */
  readonly ui: FakeReplUi | undefined;
}

async function attempt(
  argv: readonly string[],
  options: {
    readonly lines?: readonly string[];
    readonly isTty?: boolean;
    readonly env?: Readonly<Record<string, string>>;
    readonly body?: RunBody;
    readonly clearScreen?: () => void;
    /** 注入界面宿主：走常驻输入框那条路，而不是按行读。 */
    readonly withUi?: boolean;
  } = {},
): Promise<Attempt> {
  const out: string[] = [];
  const err: string[] = [];
  const session = fakeReplSession();
  const seen: ReplSessionOptions[] = [];
  let opened = 0;
  let ui: FakeReplUi | undefined;
  const code = await runCli(
    argv,
    { out: (t) => out.push(t), err: (t) => err.push(t) },
    {
      env: { ...(options.env ?? ENV), [ENV_KEYS.home]: testHome.home },
      homedir: testHome.home,
      connect: createScriptedConnector(options.body ?? finisher),
      // 首启向导一律按"用户放弃"接：本文件验的是持续会话那条路，
      // 不注入的话缺配置的用例会去挂一个真界面，然后等到超时。
      runWizard: async () => undefined,
      ...(options.isTty === undefined ? {} : { isTty: options.isTty }),
      repl: {
        openSession: (given) => {
          opened += 1;
          seen.push(given);
          return Promise.resolve(session);
        },
        stdin: Readable.from((options.lines ?? []).map((line) => `${line}\n`)),
        stdout: sink(),
        ...(options.clearScreen === undefined ? {} : { clearScreen: options.clearScreen }),
        ...(options.withUi === true
          ? {
              mount: (given) => {
                ui = fakeReplUi(options.lines ?? [], given);
                return ui;
              },
            }
          : {}),
      },
    },
  );
  return { code, out, err, opened, session, seen, ui };
}

describe('给了任务：一次性形态，退出码一个字不变', () => {
  it('连着终端也不进持续会话——任务给了就跑那一个任务', async () => {
    const result = await attempt(['run', '干点活'], { isTty: true });

    expect(result.opened).toBe(0);
    expect(result.code).toBe(EXIT_CODES.OK);
  });

  it('伪成功仍然是码 3，与 0 分得开', async () => {
    const result = await attempt(['run', '干点活'], { isTty: true, body: capped });

    expect(result.code).toBe(EXIT_CODES.MAX_TURNS);
    expect(result.opened).toBe(0);
  });
});

describe('没给任务：有人可对话才进持续会话', () => {
  it('连着终端时进持续会话，输入按行喂进去，收场是码 0', async () => {
    const result = await attempt(['run'], { isTty: true, lines: ['第一句', '第二句'] });

    expect(result.opened).toBe(1);
    expect(result.session.prompts).toEqual(['第一句', '第二句']);
    expect(result.code).toBe(EXIT_CODES.OK);
  });

  it('没有终端时仍是参数错误码 2，且**一个会话都没开**', async () => {
    const result = await attempt(['run']);

    expect(result.code).toBe(EXIT_CODES.USAGE);
    expect(result.opened).toBe(0);
  });

  it('`--json` 蕴含非交互，因此它压得住 `--interactive`，落回码 2', async () => {
    const result = await attempt(['run', '--json', '--interactive'], { isTty: true });

    expect(result.code).toBe(EXIT_CODES.USAGE);
    expect(result.opened).toBe(0);
  });

  it('显式 `--interactive` 时不必连着终端也能进持续会话', async () => {
    const result = await attempt(['run', '--interactive'], { lines: ['干活'] });

    expect(result.opened).toBe(1);
    expect(result.session.prompts).toEqual(['干活']);
  });

  it('端点没配好时仍是码 2：**一次模型调用都没发起**，不该先把会话开起来', async () => {
    // 数据根隔离，理由同 `run.test.ts`：空 env 不再等于"什么都没配"。
    const isolated = fs.mkdtempSync(path.join(tmpdir(), 'topos-isolated-'));
    const result = await attempt(['run'], {
      isTty: true,
      env: { TOPOS_ASCII: '1', [ENV_KEYS.home]: isolated },
    });
    fs.rmSync(isolated, { recursive: true, force: true });

    expect(result.code).toBe(EXIT_CODES.USAGE);
    expect(result.opened).toBe(0);
    expect(result.err.join('')).toContain(ENV_KEYS.baseUrl);
  });

  it('`--session` 指定的会话标识被交给持续会话，而不是被吞掉', async () => {
    const result = await attempt(['run', '--session', 'sess-x'], { isTty: true });

    expect(result.seen[0]?.sessionId).toBe('sess-x');
  });

  it('收场时会话被关掉——进程退了它还开着，就等于把工作区句柄留在原地', async () => {
    const result = await attempt(['run'], { isTty: true, lines: ['干活'] });

    expect(result.session.disposals).toBe(1);
  });
});

/**
 * 裸 `topos` 的形状（本变更改的那一条）。
 *
 * 它此前打用法，而那是被早期默认行为反推出来的形状：一个持续会话形态的工具，
 * 最常敲的那一下必须直接进会话。用法归 `--help`（见 `cli.test.ts`）。
 */
describe('裸 topos 就是持续会话', () => {
  it('连着终端时直接进会话，输入照样按行喂进去', async () => {
    const result = await attempt([], { isTty: true, lines: ['第一句', '第二句'] });

    expect(result.opened).toBe(1);
    expect(result.session.prompts).toEqual(['第一句', '第二句']);
    expect(result.code).toBe(EXIT_CODES.OK);
  });

  it('没有终端时不进会话，落回码 2，且提示里说得出怎么办', async () => {
    const result = await attempt([]);

    expect([result.code, result.opened]).toEqual([EXIT_CODES.USAGE, 0]);
    expect(result.err.join('')).toContain('--interactive');
  });

  it('与 `topos run`（不给任务）完全同一条路径——两个入口不许各走各的', async () => {
    const bare = await attempt([], { isTty: true, lines: ['干活'] });
    const explicit = await attempt(['run'], { isTty: true, lines: ['干活'] });

    expect(bare.session.prompts).toEqual(explicit.session.prompts);
    expect(bare.code).toBe(explicit.code);
  });
});

describe('接上界面之后（tasks 3.1 / 4.3）', () => {
  it('每一轮的两端都告诉了界面——静态区据此整体归并已完成的轮次', async () => {
    const result = await attempt([], { isTty: true, lines: ['一', '二'], withUi: true });

    expect(result.ui?.turns).toEqual(['start:一', 'end', 'start:二', 'end']);
  });

  it('运行事件走界面，而**标准输出上一个字都不打**——两者写同一块屏幕会互相擦掉', async () => {
    const result = await attempt([], { isTty: true, lines: ['干活'], withUi: true });

    expect(result.out).toEqual([]);
    expect(result.ui?.events.map((event) => event.kind)).toContain('run-finished');
  });

  it('斜杠命令的回执也走界面：它是回执，不是标准输出上的一行', async () => {
    const result = await attempt([], { isTty: true, lines: ['/help'], withUi: true });

    expect(result.out).toEqual([]);
    expect(result.ui?.notes.join('\n')).toContain('/context');
  });

  it('起运行失败时错误进界面的错误通道，而不是消失', async () => {
    const result = await attempt([], { isTty: true, lines: ['干活'], withUi: true, env: ENV });
    expect(result.ui?.errors).toEqual([]);

    // 端点在这条链上是脚本化的，因此这里换一个真会炸的：起运行本身失败。
    const out: string[] = [];
    const err: string[] = [];
    let broken: FakeReplUi | undefined;
    const session = fakeReplSession();
    await runCli(
      [],
      { out: (t) => out.push(t), err: (t) => err.push(t) },
      {
        env: testHome.env(ENV),
        homedir: testHome.home,
        isTty: true,
        connect: createScriptedConnector(finisher),
        repl: {
          openSession: () =>
            Promise.resolve({
              ...session,
              beginTurn: () => Promise.reject(new Error('连不上端点')),
            }),
          mount: (given) => {
            broken = fakeReplUi(['干活'], given);
            return broken;
          },
        },
      },
    );

    expect(broken?.errors.join('')).toContain('连不上端点');
    // 一轮炸了照样收尾：界面上不许留一个永远"运行中"的指示。
    expect(broken?.turns).toEqual(['start:干活', 'end']);
  });

  it('界面拿到的横幅与口径来自配置——用量口径不是界面自己猜的', async () => {
    const result = await attempt([], {
      isTty: true,
      lines: [],
      withUi: true,
      env: {
        ...ENV,
        TOPOS_MODEL_USAGE_SCOPE: 'cache-excluded',
        TOPOS_MODEL_CONTEXT_WINDOW: '128000',
      },
    });

    expect(result.ui?.options.settings).toEqual({ scope: 'cache-excluded', window: 128_000 });
    expect(result.ui?.options.facts().sessionId).toBe(result.session.sessionId);
  });

  it('口径拼错时在开会话之前就落定成码 2——一个被当成"没配"的口径会少算一个数量级', async () => {
    const result = await attempt([], {
      isTty: true,
      env: { ...ENV, TOPOS_MODEL_USAGE_SCOPE: 'cache-inclded' },
    });

    expect([result.code, result.opened]).toEqual([EXIT_CODES.USAGE, 0]);
    expect(result.err.join('')).toContain('TOPOS_MODEL_USAGE_SCOPE');
  });

  it('窗口大小写成负数同样是参数错误，而不是"当没配"', async () => {
    const result = await attempt([], {
      isTty: true,
      env: { ...ENV, TOPOS_MODEL_CONTEXT_WINDOW: '-1' },
    });

    expect(result.code).toBe(EXIT_CODES.USAGE);
  });

  it('收场时界面被卸载——留着它，进程退不出去', async () => {
    const result = await attempt([], { isTty: true, lines: ['干活'], withUi: true });

    expect(result.ui?.unmounted).toBe(1);
  });
});

describe('`/clear` 的缺省清屏动作', () => {
  it('不注入清屏动作时，走的是往标准输出写一段回到左上角并清空的控制序列', async () => {
    const result = await attempt(['run'], { isTty: true, lines: ['/clear'] });

    // 断的是行为本身（屏幕真的被清了），不是排版：`/clear` 除此之外什么都不做。
    expect(result.out.join('')).toContain('[2J');
    expect(result.session.prompts).toEqual([]);
  });

  it('注入了清屏动作就用注入的那个', async () => {
    let cleared = 0;
    const result = await attempt(['run'], {
      isTty: true,
      lines: ['/clear'],
      clearScreen: () => {
        cleared += 1;
      },
    });

    expect(cleared).toBe(1);
    expect(result.out.join('')).not.toContain('[2J');
  });
});
