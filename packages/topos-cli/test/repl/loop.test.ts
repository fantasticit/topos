/**
 * 会话循环的形状（tasks 1.2 / 1.3 / 2.1 / 2.8 / 2.9 / 2.10）。
 *
 * 这里替掉的是**会话侧**（不必起真运行时），保留的是**整条协议链**：假会话交出来的
 * 每一轮连接都是真的同进程传输对，帧真的被编码成一行文本再解回来。理由与
 * `run.test.ts` 相同——打桩打到传输层，"帧结构对不对"这类问题就永远测不出来。
 *
 * 循环这一层要验的只有一件事：**读一行 → 分派 → 起一次运行 → 释放**这个形状对不对。
 * "第二轮真的看得见第一轮"由 `session.test.ts` 在真组合根上验。
 */
import { describe, expect, it } from 'vitest';

import { EXIT_CODES } from '@/exit-codes.js';
import type { RunBody, RunChannel } from '@/commands/serve.js';
import { runReplLoop } from '@/repl/loop.js';
import type { ReplSession } from '@/repl/types.js';

import { FAKE_USAGE, fakeReplSession, scriptedReader } from '../fixtures/repl-session.js';

function capture(): {
  out: string[];
  err: string[];
  io: { out: (t: string) => void; err: (t: string) => void };
} {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (t) => out.push(t), err: (t) => err.push(t) } };
}

describe('一个会话，多次运行（tasks 1.2）', () => {
  it('三句话跑三轮，每一轮的连接都被关掉——一个都不许悬着', async () => {
    const session = fakeReplSession();
    const shell = capture();

    const code = await runReplLoop({
      io: shell.io,
      readLine: scriptedReader(['第一句', '第二句', '第三句']),
      session,
    });

    expect(session.prompts).toEqual(['第一句', '第二句', '第三句']);
    expect(session.closed).toBe(3);
    expect(code).toBe(EXIT_CODES.OK);
  });

  it('运行体炸了也照样关连接，且**这一轮的失败不结束整场对话**', async () => {
    const boom: RunBody = async () => {
      throw new Error('运行体炸了');
    };
    const session = fakeReplSession(boom);
    const shell = capture();

    await runReplLoop({ io: shell.io, readLine: scriptedReader(['一', '二']), session });

    // 第一轮炸了，第二轮照样跑得起来：会话与历史都还在。
    expect(session.prompts).toEqual(['一', '二']);
    expect(session.closed).toBe(2);
  });

  it('起运行本身就失败时，如实报一句并接着等下一行', async () => {
    const session = fakeReplSession();
    const failing: ReplSession = {
      ...session,
      beginTurn: (spec) =>
        spec.prompt === '一' ? Promise.reject(new Error('连不上')) : session.beginTurn(spec),
    };
    const shell = capture();

    const code = await runReplLoop({
      io: shell.io,
      readLine: scriptedReader(['一', '二']),
      session: failing,
    });

    expect(shell.err.join('\n')).toContain('连不上');
    expect(session.prompts).toEqual(['二']);
    expect(code).toBe(EXIT_CODES.OK);
  });

  it('空行不起运行——用户只是按了回车', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({ io: shell.io, readLine: scriptedReader(['', '   ', '干活']), session });

    expect(session.prompts).toEqual(['干活']);
  });

  it('输入结束（EOF）即收场，退出码是 0：整场对话的结局不由末轮决定', async () => {
    const shell = capture();

    const code = await runReplLoop({
      io: shell.io,
      readLine: scriptedReader([]),
      session: fakeReplSession(),
    });

    expect(code).toBe(EXIT_CODES.OK);
  });

  it('每轮的运行标识各不相同——同一个标识会让运行索引与帧头对不上', async () => {
    const seen: string[] = [];
    const session = fakeReplSession();
    const recording: ReplSession = {
      ...session,
      beginTurn: (spec) => {
        seen.push(spec.runId);
        return session.beginTurn(spec);
      },
    };

    await runReplLoop({
      io: capture().io,
      readLine: scriptedReader(['一', '二', '三']),
      session: recording,
      // 固定时钟：标识若只由时钟决定，这一条就会当场撞车。
      now: () => 1_700_000_000_000,
    });

    expect(new Set(seen).size).toBe(3);
  });
});

describe('斜杠命令本地处理，不起运行（tasks 2.1 / 2.8 / 2.10）', () => {
  it('`/help` 列出全部命令，且**没有起任何一轮运行**', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({ io: shell.io, readLine: scriptedReader(['/help']), session });

    expect(session.prompts).toEqual([]);
    const printed = shell.out.join('\n');
    for (const name of ['/help', '/new', '/clear', '/model', '/context', '/ws', '/exit']) {
      expect(printed).toContain(name);
    }
  });

  it('光敲一个 `/` 就能看见命令清单——发现性靠界面，不靠文档', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({ io: shell.io, readLine: scriptedReader(['/']), session });

    expect(session.prompts).toEqual([]);
    expect(shell.out.join('\n')).toContain('/context');
  });

  it('`/exit` 结束循环：它后面的话一句都不会被跑', async () => {
    const session = fakeReplSession();
    const shell = capture();

    const code = await runReplLoop({
      io: shell.io,
      readLine: scriptedReader(['干活', '/exit', '这句不该跑']),
      session,
    });

    expect(session.prompts).toEqual(['干活']);
    expect(code).toBe(EXIT_CODES.OK);
  });

  it('`/new` 与 `/clear` 都不起运行，但只有前者换了会话', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({ io: shell.io, readLine: scriptedReader(['/clear', '/new']), session });

    expect(session.prompts).toEqual([]);
    expect(session.renewals).toBe(1);
  });

  it('未注册的 `/xxx` 照样起运行（它是普通输入），并且界面说清了这一点', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({ io: shell.io, readLine: scriptedReader(['/etc/hosts 是什么']), session });

    expect(session.prompts).toEqual(['/etc/hosts 是什么']);
    expect(shell.out.join('\n')).toContain('/etc/hosts');
  });
});

/**
 * 插件贡献的命令（`topos-plugin-open-surface` design §3）。
 *
 * 铁律的两半在这里各有一条守着：**命令本身被拦下**（`prompts` 里没有那一行），
 * 而**匹配不上的斜杠输入照样发出去**（上一节最后那条）。
 */
describe('插件命令接进循环', () => {
  const reader = {
    name: 'acme_reader',
    summary: '在资料中检索',
    action: { kind: 'send', template: '检索：{args}' },
  };
  const draft = {
    name: 'acme_draft',
    summary: '起草一段内容供编辑',
    action: { kind: 'insert', template: '请起草：{args}' },
  };

  it('`send` 命令发出去的是展开后的文本，命令那一行一个字都没进去', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({
      io: shell.io,
      readLine: scriptedReader(['/acme_reader 拓扑斯']),
      session,
      pluginCommands: {
        sources: [{ pluginId: 'acme-reader', commands: [reader] }],
        reservedNames: [],
      },
    });

    expect(session.prompts).toEqual(['检索：拓扑斯']);
    expect(session.prompts.join('\n')).not.toContain('/acme_reader');
  });

  it('`insert` 不起运行：命令行没有输入框可填，内容摆出来交给用户', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({
      io: shell.io,
      readLine: scriptedReader(['/acme_draft 年度总结']),
      session,
      pluginCommands: {
        sources: [{ pluginId: 'acme-reader', commands: [draft] }],
        reservedNames: [],
      },
    });

    expect(session.prompts).toEqual([]);
    expect(shell.out.join('\n')).toContain('请起草：年度总结');
  });

  it('`/` 与 `/help` 的清单里都有插件命令——两处念的是同一张合成表', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({
      io: shell.io,
      readLine: scriptedReader(['/', '/help']),
      session,
      pluginCommands: {
        sources: [{ pluginId: 'acme-reader', commands: [reader] }],
        reservedNames: [],
      },
    });

    expect(session.prompts).toEqual([]);
    expect(shell.out.filter((line) => line.includes('/acme_reader'))).toHaveLength(2);
  });

  it('被拒的命令在开场就说给用户听：静默不装是这里唯一不可接受的处置', async () => {
    const session = fakeReplSession();
    const shell = capture();

    await runReplLoop({
      io: shell.io,
      readLine: scriptedReader([]),
      session,
      pluginCommands: {
        sources: [
          { pluginId: 'acme-reader', commands: [reader] },
          { pluginId: 'other-reader', commands: [reader] },
        ],
        reservedNames: [],
      },
    });

    // 两个插件撞名，两个都不装，两条都得有话说。
    expect(shell.out.filter((line) => line.includes('acme_reader'))).toHaveLength(2);
  });
});

describe('应答通道的有无（与一次性模式同一条规矩）', () => {
  /** 一个先问审批、再收尾的运行体。裁决记进 `seen`。 */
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
      return { status: 'ok', usage: FAKE_USAGE };
    };
  }

  it('不给应答通道时结局是「不可用」——不是「拒绝」', async () => {
    const seen: string[] = [];

    await runReplLoop({
      io: capture().io,
      readLine: scriptedReader(['干活']),
      session: fakeReplSession(asker(seen)),
    });

    expect(seen).toEqual(['unavailable']);
  });

  it('给了应答通道时，按下的键真的回到了运行体手里', async () => {
    const seen: string[] = [];

    await runReplLoop({
      io: capture().io,
      readLine: scriptedReader(['干活']),
      session: fakeReplSession(asker(seen)),
      onPrompt: async () => ({ kind: 'approval', choice: 'reject' }),
    });

    expect(seen).toEqual(['rejected']);
  });
});
