/**
 * 命令分派。
 *
 * 分派本身没有逻辑，这正是要守的东西：**退出码一律由被调用方返回**，
 * 这里不自己编码任何映射。多一处映射就多一份会漂移的表，而这张表上最要紧的
 * 那一条（码 3 不等于码 0）恰恰是漂移了也不会有人立刻发现的。
 *
 * 因此本文件的断言形态是"分派出来的码 == 直接调用被分派者拿到的码"，
 * 而不是"分派返回了 2"——后者把期望值抄了一遍，抄错了两边一起错。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runCli } from '@/cli.js';
import { AUTOMATION_CREATE_HINT, parseArgs } from '@/commands/args.js';
import { ENV_KEYS } from '@/commands/config.js';
import { USAGE, dispatch } from '@/commands/dispatch.js';
import { doctorCommand } from '@/commands/doctor.js';
import type { EndpointProbe } from '@/commands/doctor.js';
import { replayCommand } from '@/commands/replay.js';
import { reportCommand } from '@/commands/report.js';
import { wsCommand } from '@/commands/ws.js';
import { EXIT_CODES } from '@/exit-codes.js';
import { CLI_VERSION } from '@/version.js';

import { makeHome } from '../fixtures/agent-home.js';
import type { TempHome } from '../fixtures/agent-home.js';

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

const PROBE: EndpointProbe = async () => ({ ok: true, detail: 'HTTP 200' });

describe('一条命令一条分支', () => {
  it('自检的退出码原样出自自检，分派不在中间改一手', async () => {
    const env = home().env();
    const routed = await dispatch(parseArgs(['doctor']), {
      io: capture().io,
      env,
      probeEndpoint: PROBE,
    });

    expect(routed).toBe(await doctorCommand({ io: capture().io, env, probeEndpoint: PROBE }));
  });

  it('重放的退出码原样出自重放', async () => {
    const env = home().env();
    const routed = await dispatch(parseArgs(['replay', 'no-such-session']), {
      io: capture().io,
      env,
    });

    expect(routed).toBe(await replayCommand('no-such-session', { io: capture().io, env }));
  });

  it('现场导出的退出码原样出自现场导出', async () => {
    const env = home().env();
    const routed = await dispatch(parseArgs(['report', 'run-never-happened']), {
      io: capture().io,
      env,
    });

    expect(routed).toBe(
      await reportCommand(
        { runId: 'run-never-happened', out: undefined, includeFiles: false },
        { io: capture().io, env },
      ),
    );
  });

  it('工作区命令的退出码原样出自工作区命令，且三个子命令各走各的', async () => {
    const env = home().env();
    const listed = await dispatch(parseArgs(['ws', 'list']), { io: capture().io, env });
    const created = await dispatch(parseArgs(['ws', 'new', 'made']), { io: capture().io, env });
    const rejected = await dispatch(parseArgs(['ws', 'use', 'ghost']), { io: capture().io, env });

    expect([listed, created, rejected]).toEqual([
      await wsCommand({ action: 'list' }, { io: capture().io, env }),
      EXIT_CODES.OK,
      EXIT_CODES.USAGE,
    ]);
  });

  it('版本与用法各自打一件事，且用法进标准输出、参数错误进标准错误', async () => {
    const version = capture();
    const help = capture();
    const wrong = capture();
    await dispatch(parseArgs(['--version']), { io: version.io, env: {} });
    await dispatch(parseArgs(['--help']), { io: help.io, env: {} });
    await dispatch(parseArgs(['no-such-command']), { io: wrong.io, env: {} });

    expect(version.out).toEqual([CLI_VERSION]);
    expect(help.out).toEqual([USAGE]);
    expect([wrong.out, wrong.err.length]).toEqual([[], 1]);
  });

  it('参数错误把用法一并带上——报错时用户手边就该有那张表', async () => {
    const shell = capture();
    const code = await dispatch(parseArgs(['run', 'x', '--turbo']), { io: shell.io, env: {} });

    expect(code).toBe(EXIT_CODES.USAGE);
    expect(shell.err.join('')).toContain(USAGE);
  });

  /**
   * **「怎么新建一条定时任务」在 `--help` 与参数错两处只有一个说法。**
   *
   * `USAGE` 里从前手抄了一份措辞不同的（`args.ts` 那句注释同时宣布着"只有这一份"）。
   * 判据落在**两处的字逐字相同**上：断言的右边是常量本身，不是抄一遍那句话——抄一遍
   * 的用例会在下一次正常的措辞改进时误红，而它守不住"两处说同一句"这件事。
   *
   * 折行是排版，不是措辞，所以比对前先把 `USAGE` 里的换行与缩进收掉。
   */
  it('新建那条路的说明，--help 与参数错是同一份字', () => {
    const parsed = parseArgs(['automation', 'add']);

    expect(parsed.kind === 'usage-error' ? parsed.message : '').toContain(AUTOMATION_CREATE_HINT);
    expect(USAGE.replace(/\s*\n\s*/g, '')).toContain(AUTOMATION_CREATE_HINT);
  });
});

describe('缺省连接器', () => {
  it('不注入连接器时，命令行接的是同进程运行时并**真的去连配置的端点**', async () => {
    // 端口 1 是保留端口，本机没有人在听。连不上属于运行错误（码 1），
    // 而不是参数错误（码 2）——码 2 的含义是"未发起任何模型调用"。
    const code = await runCli(['run', '干点活'], capture().io, {
      env: home().env({ [ENV_KEYS.baseUrl]: 'http://127.0.0.1:1/v1' }),
    });

    expect(code).toBe(EXIT_CODES.ERROR);
  });

  it('端点没配好时缺省连接器一次都不去连——码 2 就是这个意思', async () => {
    const code = await runCli(['run', '干点活'], capture().io, {
      env: { [ENV_KEYS.home]: home().home },
    });

    expect(code).toBe(EXIT_CODES.USAGE);
  });
});
