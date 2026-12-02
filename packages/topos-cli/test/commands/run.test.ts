/**
 * `topos run` 端到端（tasks 5.1 / 5.2 / 5.3，spec「退出码区分伪成功」「无应答通道时审批为不可用」）。
 *
 * 这里跑的是**整条链**：命令层 → 驱动 → 同进程传输（含完整编解码）→ 服务端 →
 * 一个脚本化的运行体。只有模型端点被替换掉了，其余一处没打桩——
 * 打桩打到传输层，"帧结构对不对"这类问题就永远测不出来。
 *
 * 交互与非交互的差别在这里只有一个开关，而这正是它该有的样子：
 * 有没有人可问是**环境**的属性，不是两套代码。
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { toolPresentationReceiptEvent } from '@topos/core/protocol';

import { EXIT_CODES } from '@/exit-codes.js';
import { runCli } from '@/cli.js';
import { ENV_KEYS } from '@/commands/config.js';
import { createScriptedConnector } from '@/commands/connect.js';
import type { RunBody, RunChannel } from '@/commands/serve.js';
import type { MountTui, MountedTui } from '@/commands/tui.js';
import type { PromptAnswer } from '@/render/types.js';

const FIXED_TS = 1_700_000_000_000;

/** 端点配好了的环境。真正的端点在测试里由脚本化运行体顶替。 */
const ENV = {
  [ENV_KEYS.baseUrl]: 'http://127.0.0.1:11434/v1',
  [ENV_KEYS.apiKey]: 'test-key',
  [ENV_KEYS.model]: 'test-model',
  TOPOS_ASCII: '1',
} as const;

const USAGE = {
  inputTokens: 3,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 2,
  wallMs: 7,
};

/** 一个必然空的数据根：与跑测试的人自己的 `~/.topos` 隔离开。 */
function isolatedHome(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'topos-isolated-'));
  isolated.push(dir);
  return dir;
}

const isolated: string[] = [];

afterEach(() => {
  for (const dir of isolated.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function capture(): {
  io: { out: (t: string) => void; err: (t: string) => void };
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (t) => out.push(t), err: (t) => err.push(t) }, out, err };
}

/** 一个只报结局的运行体。 */
function finisher(
  status: 'ok' | 'error' | 'max_turns' | 'interrupted' | 'truncated',
  code?: string,
): RunBody {
  return async () => ({
    status,
    usage: USAGE,
    ...(code === undefined ? {} : { error: { code, message: '来自脚本化运行体' } }),
  });
}

/** 一个先问审批、再按结局收尾的运行体。裁决被记进 `seen`。 */
function asker(seen: string[]): RunBody {
  return async (channel: RunChannel) => {
    const reply = await channel.ask({
      type: 'permission',
      violation: {
        kind: 'path.outside',
        path: '/etc/hosts',
        workspaceRoot: '/ws',
        access: 'write',
      },
      toolName: 'Bash',
    });
    seen.push(reply.type === 'permission' ? reply.decision : `意外的应答：${reply.type}`);
    return { status: 'ok', usage: USAGE };
  };
}

async function runWith(
  argv: readonly string[],
  body: RunBody,
  extra: { mount?: MountTui; isTty?: boolean } = {},
): Promise<{ code: number; out: string[]; err: string[] }> {
  const shell = capture();
  const code = await runCli(argv, shell.io, {
    env: { ...ENV, [ENV_KEYS.home]: isolatedHome() },
    now: () => FIXED_TS,
    connect: createScriptedConnector(body, () => FIXED_TS),
    ...(extra.mount === undefined ? {} : { mount: extra.mount }),
    ...(extra.isTty === undefined ? {} : { isTty: extra.isTty }),
  });
  return { code, out: shell.out, err: shell.err };
}

describe('退出码端到端（tasks 5.2 / 5.3）', () => {
  it('真实非交互 run 先输出 pending，started 再补充物化标题与摘要', async () => {
    const body: RunBody = async (channel) => {
      channel.emit({
        type: 'tool.pending',
        callId: 'synthetic-call',
        name: 'synthetic.tool',
        bytes: 18,
      });
      channel.emit(
        toolPresentationReceiptEvent({
          callId: 'synthetic-call',
          uiPresentation: { title: 'Synthetic title', tone: 'neutral', icon: 'spark' },
        }),
      );
      channel.emit({
        type: 'tool.started',
        callId: 'synthetic-call',
        name: 'synthetic.tool',
        kind: 'other',
        input: { query: 'safe summary' },
      });
      channel.emit({
        type: 'tool.finished',
        callId: 'synthetic-call',
        name: 'synthetic.tool',
        kind: 'other',
        status: 'ok',
      });
      return { status: 'ok', usage: USAGE };
    };

    const result = await runWith(['run', '执行合成工具'], body);
    const output = result.out.join('\n');
    expect(output).not.toContain('synthetic.tool');
    expect(output.split('Synthetic title')).toHaveLength(3);
    expect(output).toContain('safe summary');
  });

  it('断线续传只收到 receipt 与 finished 时，真实 run 仍不泄漏 raw tool id', async () => {
    const body: RunBody = async (channel) => {
      channel.emit(
        toolPresentationReceiptEvent({
          callId: 'synthetic-call',
          uiPresentation: { title: 'Synthetic title', tone: 'neutral', icon: 'spark' },
        }),
      );
      channel.emit({
        type: 'tool.finished',
        callId: 'synthetic-call',
        name: 'synthetic.tool',
        kind: 'other',
        status: 'ok',
      });
      return { status: 'ok', usage: USAGE };
    };

    const output = (await runWith(['run', '继续合成工具'], body)).out.join('\n');
    expect(output).not.toContain('synthetic.tool');
    expect(output.split('Synthetic title')).toHaveLength(2);
  });

  it('正常结束是 0', async () => {
    expect((await runWith(['run', '干点活'], finisher('ok'))).code).toBe(EXIT_CODES.OK);
  });

  it('达到最大轮数是 3，**不与 0 混同**', async () => {
    const capped = await runWith(['run', '干点活'], finisher('max_turns'));
    const fine = await runWith(['run', '干点活'], finisher('ok'));

    expect(capped.code).toBe(EXIT_CODES.MAX_TURNS);
    expect(capped.code).not.toBe(fine.code);
  });

  it('运行出错是 1', async () => {
    expect((await runWith(['run', 'x'], finisher('error', 'BOOM'))).code).toBe(EXIT_CODES.ERROR);
  });

  it('被中止是 4', async () => {
    expect((await runWith(['run', 'x'], finisher('interrupted'))).code).toBe(
      EXIT_CODES.INTERRUPTED,
    );
  });

  it('沙箱不可用是 5，靠错误码分流而不是匹配文案', async () => {
    expect((await runWith(['run', 'x'], finisher('error', 'SANDBOX_UNAVAILABLE'))).code).toBe(
      EXIT_CODES.SANDBOX_UNAVAILABLE,
    );
  });

  it('运行体自己炸了也有终态：报错误码 1，而不是永远等下去', async () => {
    const boom: RunBody = async () => {
      throw new Error('运行体炸了');
    };

    expect((await runWith(['run', 'x'], boom)).code).toBe(EXIT_CODES.ERROR);
  });

  it('运行体抛出的沙箱错误保留原码，因而仍然报 5', async () => {
    const boom: RunBody = async () => {
      throw Object.assign(new Error('本主机上没有可用的沙箱后端'), {
        code: 'SANDBOX_UNAVAILABLE',
      });
    };

    expect((await runWith(['run', 'x'], boom)).code).toBe(EXIT_CODES.SANDBOX_UNAVAILABLE);
  });
});

describe('参数与配置错误是码 2（未发起任何模型调用）', () => {
  it('没给任务时报 2', async () => {
    expect((await runWith(['run'], finisher('ok'))).code).toBe(EXIT_CODES.USAGE);
  });

  it('未配置端点时报 2，且点名缺了哪几项', async () => {
    const shell = capture();
    const code = await runCli(['run', 'x'], shell.io, {
      // **数据根必须隔离**：配置有了落盘这个第二来源之后，一个空的 env 不再等于
      // "什么都没配"——不指定的话它会去读跑这套测试的人自己的 `~/.topos`，
      // 于是这条用例在配过 topos 的机器上红、在没配过的机器上绿。
      env: { [ENV_KEYS.home]: isolatedHome() },
      connect: createScriptedConnector(finisher('ok')),
    });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).toContain(ENV_KEYS.baseUrl);
  });

  it('补零清单里有拼错的字段时报 2，且点名是哪个——不许拖到第一次模型调用才炸', async () => {
    const shell = capture();
    const code = await runCli(['run', 'x'], shell.io, {
      env: { ...ENV, [ENV_KEYS.home]: isolatedHome(), [ENV_KEYS.fillUsage]: 'cacheWriteToken' },
      connect: createScriptedConnector(finisher('ok')),
    });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).toContain('cacheWriteToken');
  });

  it('未知参数报 2', async () => {
    expect((await runWith(['run', 'x', '--turbo'], finisher('ok'))).code).toBe(EXIT_CODES.USAGE);
  });
});

describe('非交互模式：没有应答通道（tasks 4.3，spec 场景）', () => {
  it('审批结局是「不可用」，回到运行体手里的就是它', async () => {
    const seen: string[] = [];
    await runWith(['run', 'x'], asker(seen), { isTty: false });

    expect(seen).toEqual(['unavailable']);
  });

  it('输出里「不可用」与「拒绝」可区分——不是同一句话', async () => {
    const unavailable = await runWith(['run', 'x'], asker([]), { isTty: false });
    // 同一条链路，唯一的差别是有没有人可问：这次有人，且他按了拒绝。
    // 应答要用真实的 prompt id——从事件里取，而不是猜一个。
    const mount: MountTui = (options): MountedTui => {
      const unsubscribe = options.source.subscribe((event) => {
        if (event.kind === 'prompt-opened') {
          options.onAnswer?.(event.prompt.id, { kind: 'approval', choice: 'reject' });
        }
      });
      return { unmount: unsubscribe };
    };
    const rejectedSeen: string[] = [];
    const rejected = await runWith(['run', 'x'], asker(rejectedSeen), { mount, isTty: true });

    expect(unavailable.out.join('\n')).not.toBe(rejected.out.join('\n'));
    expect(unavailable.out.join('\n')).toContain('未询问');
  });

  it('--json 把帧按行打印到标准输出', async () => {
    const result = await runWith(['run', 'x', '--json'], finisher('ok'));
    const frames = result.out.map((line) => JSON.parse(line) as { kind: string });

    expect(frames.map((frame) => frame.kind)).toEqual(['event']);
  });

  it('--json 蕴含非交互：即便连着终端也不挂界面', async () => {
    let mounted = 0;
    const mount: MountTui = (): MountedTui => {
      mounted += 1;
      return { unmount: () => undefined };
    };
    await runWith(['run', 'x', '--json'], finisher('ok'), { mount, isTty: true });

    expect(mounted).toBe(0);
  });
});

describe('交互模式：三种结局都回得去（tasks 4.1）', () => {
  /** 界面的替身：一挂上就替用户按下指定的键。 */
  function autoAnswer(choice: 'allow' | 'reject' | 'cancel'): MountTui {
    return (options): MountedTui => {
      const answer: PromptAnswer = { kind: 'approval', choice };
      const unsubscribe = options.source.subscribe((event) => {
        if (event.kind === 'prompt-opened') {
          options.onAnswer?.(event.prompt.id, answer);
        }
      });
      return { unmount: unsubscribe };
    };
  }

  it('允许 / 拒绝 / 取消 三种按键各自回到运行体手里', async () => {
    const decisions: string[] = [];
    for (const choice of ['allow', 'reject', 'cancel'] as const) {
      const seen: string[] = [];
      await runWith(['run', 'x'], asker(seen), { mount: autoAnswer(choice), isTty: true });
      decisions.push(seen[0] ?? '（没答复）');
    }

    expect(decisions).toEqual(['allowed-once', 'rejected', 'cancelled']);
  });

  it('交互模式下界面真的被挂上，且退出前被卸载', async () => {
    let unmounted = 0;
    const mount: MountTui = (): MountedTui => ({
      unmount: () => {
        unmounted += 1;
      },
    });
    await runWith(['run', 'x'], finisher('ok'), { mount, isTty: true });

    expect(unmounted).toBe(1);
  });

  /**
   * **界面必须先把最后一帧画出来，再被拆掉。**
   *
   * 这不是排版细节：最后一批事件里有这一轮的文本收尾、产出行与运行摘要，
   * 而产出行上那条取回命令是用户接下来唯一的动作依据。React 把这次更新排在一个
   * 宏任务上，紧接着在同一个微任务里 `unmount()`，那一帧连同内容一起消失——
   * 真 pty 里量过，立刻拆则六次全丢。
   *
   * 断言的形态因此是**调度顺序**而不是像素：最后一个事件到达时排一个宏任务，
   * 它必须先于卸载跑到。
   */
  it('卸载界面之前让出一次宏任务——否则最后一帧（含产出行）永远画不出来', async () => {
    const order: string[] = [];
    const mount: MountTui = (options): MountedTui => {
      const unsubscribe = options.source.subscribe((event) => {
        if (event.kind === 'run-finished') {
          setImmediate(() => order.push('painted'));
        }
      });
      return {
        unmount: () => {
          order.push('unmount');
          unsubscribe();
        },
      };
    };

    await runWith(['run', 'x'], finisher('ok'), { mount, isTty: true });

    expect(order).toEqual(['painted', 'unmount']);
  });

  it('没有终端时默认非交互——不确定时按"没人可问"办', async () => {
    let mounted = 0;
    const mount: MountTui = (): MountedTui => {
      mounted += 1;
      return { unmount: () => undefined };
    };
    await runWith(['run', 'x'], finisher('ok'), { mount });

    expect(mounted).toBe(0);
  });
});
