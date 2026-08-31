/**
 * `topos daemon start / status / stop / uninstall`——**收编之后的那一版**。
 *
 * 这四条命令从前各自管着命令行**自己那套**后台服务：自己的单实例锁（固定端口
 * 47918）、自己的控制通道、自己的实例文件（里面躺着一把长期控制面口令）。那套东西
 * 与桌面宿主互不知情，且 `runDaemon` **根本不启动宿主**——拉起来的进程没有控制面、
 * 没有自动化存储、没有调度器，而壳读的是 `<home>/daemon.json`，那份文件压根不会出现。
 *
 * 现在它们是**宿主那个后台服务的客户端**。于是本文件守的四件事全都换了主语：
 *
 *  - `start` 拉起的是**宿主的入口**，命令行自己不再跑任何运行时；
 *  - `status` / `stop` 认的是宿主留下的 `daemon.json`，不是命令行自己的实例文件；
 *  - `stop` 走**进程号 + 终止信号**，因为宿主入口没有 `stop` 子命令，而凭据被抢先
 *    兑走时控制面那条路根本走不通；
 *  - `uninstall` 仍然停掉**且**撤销开机自启注册——**没有卸载路径的自启是流氓软件的
 *    定义**，这一条与谁在跑无关，一个字都没变。
 *
 * 措辞不进断言（`rules/user-facing-copy.md` 末段）：守的是结构——那一段在不在、
 * 退出码对不对，不是那一段写的是哪几个字。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { serializeHeartbeat, type HealthVerdict, type HeartbeatRecord } from '@topos/core/health';
import { automationHealthDetail } from '@topos/plugin-automation/node';

import { parseArgs } from '@/commands/args';
import { DAEMON_ACTIONS, daemonCommand } from '@/commands/daemon';
import { autostartRegistrarFor } from '@/commands/daemon-autostart';
import { hostLaunchCommand } from '@/commands/daemon-host';
import { daemonRecordPathsOf, readDaemonHealth } from '@/commands/daemon-records';
import { dispatch } from '@/commands/dispatch';
import type { AutostartRegistrar, AutostartRevokeOutcome } from '@/commands/daemon-autostart';
import type { DaemonDeps } from '@/commands/daemon';
import type { CliIo } from '@/cli';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-daemon-cmd-'));
  temporary.push(made);
  return made;
}

interface Captured extends CliIo {
  readonly outLines: string[];
  readonly errLines: string[];
}

function captureIo(): Captured {
  const outLines: string[] = [];
  const errLines: string[] = [];
  return {
    out: (text: string) => outLines.push(text),
    err: (text: string) => errLines.push(text),
    outLines,
    errLines,
  };
}

const LIVE_PID = 4242;

/** 写一份宿主形状的连接记录。**这是 `status` / `stop` 唯一的信息来源。** */
async function writeEndpoint(home: string, pid = LIVE_PID, port = 51_234): Promise<void> {
  await writeFile(
    daemonRecordPathsOf(home).endpointFile,
    `${JSON.stringify({ v: 2, address: '127.0.0.1', pid, port })}\n`,
  );
}

interface Harness {
  readonly deps: DaemonDeps;
  readonly io: Captured;
  readonly terminated: number[];
  /** 还活着的进程号。用例往里加/删，模拟对方收场。 */
  readonly living: Set<number>;
  readonly launched: { home: string }[];
}

function harness(home: string, overrides: Partial<DaemonDeps> = {}): Harness {
  const io = captureIo();
  const terminated: number[] = [];
  const living = new Set<number>([LIVE_PID]);
  const launched: { home: string }[] = [];
  const deps: DaemonDeps = {
    io,
    env: { TOPOS_HOME: home },
    platform: 'darwin',
    alive: (pid) => living.has(pid),
    terminate: (pid) => {
      terminated.push(pid);
      return living.has(pid) ? 'sent' : 'gone';
    },
    launch: (_entry, target) => {
      launched.push({ home: target });
      return Promise.resolve({ ok: true, code: 0 });
    },
    stopTimeoutMs: 300,
    pollMs: 5,
    ...overrides,
  };
  return { deps, io, terminated, living, launched };
}

function recordingRegistrar(outcome: AutostartRevokeOutcome): AutostartRegistrar & {
  readonly calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    revoke: () => {
      calls.push('revoke');
      return Promise.resolve(outcome);
    },
  };
}

describe('daemon status', () => {
  it('没有连接记录就是「未在运行」，并指出下一步', async () => {
    const home = await tempHome();
    const { deps, io } = harness(home);

    const code = await daemonCommand('status', deps);

    expect(code).not.toBe(0);
    expect(io.outLines.join('\n')).toContain('未在运行');
    expect(io.outLines.join('\n')).toContain('topos daemon start');
  });

  /**
   * **记录在、写它的那个进程没了，同样是「未在运行」。**
   *
   * `SIGKILL`、掉电、崩溃都会留下这份记录。照着它报「正在运行」是这条命令能犯的
   * 最贵的错：用户据此以为定时任务在跑，而机器上一个进程都没有。
   */
  it('记录还在但写它的进程已经没了，报「未在运行」', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const { deps, io, living } = harness(home);
    living.clear();

    const code = await daemonCommand('status', deps);

    expect(code).not.toBe(0);
    expect(io.outLines.join('\n')).toContain('未在运行');
  });

  it('在跑的时候报出进程号、端口与最近一次心跳', async () => {
    const home = await tempHome();
    await writeEndpoint(home, LIVE_PID, 51_234);
    await writeFile(daemonRecordPathsOf(home).heartbeatFile, '{}');
    const { deps, io } = harness(home);

    const code = await daemonCommand('status', deps);
    const said = io.outLines.join('\n');

    expect(code).toBe(0);
    expect(said).toContain('正在运行');
    expect(said).toContain(String(LIVE_PID));
    expect(said).toContain('51234');
    // 心跳文件在，就得报出一个时刻，而不是「暂无」。
    expect(said).toMatch(/\d{4}-\d{2}-\d{2}T/u);
  });

  it('没有心跳记录时说「暂无」，不冒充一个时刻', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const { deps, io } = harness(home);

    await daemonCommand('status', deps);

    expect(io.outLines.join('\n')).toContain('暂无');
  });
});

/**
 * **命令行这一路装着自己的健康探针，答的是真判定。**
 *
 * 探针是每个组合根各装一次的东西：桌面宿主在 `main.ts` 里装了一个，命令行是另一个
 * 进程，不在这里装就只答得出"有没有一个活着的进程号"。而那与"定时任务到点会不会真的
 * 执行"会分叉——进程活蹦乱跳、端口连得上，调度早就不推进了。
 *
 * 判据落在**这条命令的答复真的跟着盘上那份心跳走**，不落在它写了哪几个字
 * （`rules/user-facing-copy.md` 末段）：拿同一份判定算出来的那句话去比，措辞该改的
 * 时候这条用例仍然成立；探针被拆掉、或者这里另写了一份判定，它当场红。
 */
describe('daemon status：调度器状态走 @topos/core 的真判定', () => {
  const NOW = 1_700_000_000_000;
  const BEAT_MS = 5_000;
  const TICK_MS = 30_000;

  /** 写一份后台服务形状的心跳记录。字段由 `@topos/core/health` 的编码器给。 */
  async function writeHeartbeat(
    home: string,
    overrides: Partial<HeartbeatRecord> = {},
  ): Promise<void> {
    await writeFile(
      daemonRecordPathsOf(home).heartbeatFile,
      serializeHeartbeat({
        version: 1,
        pid: LIVE_PID,
        startedEpochMs: NOW - TICK_MS,
        beatEpochMs: NOW,
        lastScheduledEpochMs: NOW,
        supervision: 'platform',
        beatIntervalMs: BEAT_MS,
        scheduleIntervalMs: TICK_MS,
        lifecycle: 'running',
        ...overrides,
      }),
    );
  }

  const statusOf = async (home: string): Promise<string> => {
    const { deps, io } = harness(home, { now: () => NOW });
    await daemonCommand('status', deps);
    return io.outLines.join('\n');
  };

  it('后台服务真跑着时答的是「在跑」，不是一句与盘上那份记录无关的固定答复', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    await writeHeartbeat(home);

    const verdict = readDaemonHealth(daemonRecordPathsOf(home), {
      nowEpochMs: NOW,
      alive: (pid) => pid === LIVE_PID,
    });

    expect(verdict.state).toBe('running');
    expect(await statusOf(home)).toContain(automationHealthDetail(verdict));
  });

  /**
   * **「在跑」与「在跑但调度停了」必须是两句不同的话。**
   *
   * 并成一句的代价不是措辞不精确，是用户拿不到下一步：前者什么都不用做，后者要弄清
   * 它为什么不动。而这一档恰恰是无人值守里最贵的那个形态——心跳照拍、端口照连，
   * 一整夜的任务一条都没执行。
   */
  it('心跳照拍但调度不推进时，答的不是「在跑」，且与健康那一档说的不是同一句', async () => {
    const [healthyHome, wedgedHome] = await Promise.all([tempHome(), tempHome()]);
    await Promise.all([writeEndpoint(healthyHome), writeEndpoint(wedgedHome)]);
    await writeHeartbeat(healthyHome);
    // 心跳是这一拍写的，最后一次成功调度却停在很久以前 = 卡死但活着。
    await writeHeartbeat(wedgedHome, {
      lastScheduledEpochMs: NOW - TICK_MS * 10,
      startedEpochMs: NOW - TICK_MS * 10,
    });

    const verdictIn = (home: string): HealthVerdict =>
      readDaemonHealth(daemonRecordPathsOf(home), {
        nowEpochMs: NOW,
        alive: (pid) => pid === LIVE_PID,
      });
    const wedged = verdictIn(wedgedHome);
    const said = await statusOf(wedgedHome);

    expect([wedged.state, wedged.reason]).toStrictEqual(['unhealthy', 'schedule-stale']);
    /*
     * 两边各比一次。**只比"两次输出不一样"是不够的**：那一行「最近一次心跳」取的是
     * 文件修改时间，两个临时目录本来就差着几毫秒，于是探针被整根拆掉时那条断言照样绿。
     */
    expect(said).toContain(automationHealthDetail(wedged));
    expect(said).not.toContain(automationHealthDetail(verdictIn(healthyHome)));
  });
});

describe('daemon stop', () => {
  it('没在跑就直说，且一个信号都不发', async () => {
    const home = await tempHome();
    const { deps, io, terminated } = harness(home);

    const code = await daemonCommand('stop', deps);

    expect(code).toBe(0);
    expect(terminated).toEqual([]);
    expect(io.outLines.join('\n')).toContain('未在运行');
  });

  /**
   * **停的是 `daemon.json` 里那个进程号。**
   *
   * 这是本次收编的落点之一：宿主入口没有 `stop` 子命令，而凭据被抢先兑走时
   * （`consumed`）手里没有会话凭证，走控制面的 `host.shutdown` 那条路不通。
   * 记录里有进程号，宿主自己装了 `SIGTERM` 处理器并在里面走完整的收场。
   */
  it('把终止信号发给记录里那个进程号，等它真的没了才报成功', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const terminated: number[] = [];
    let signaled = false;
    const { deps, io } = harness(home, {
      alive: () => !signaled,
      terminate: (pid) => {
        terminated.push(pid);
        signaled = true;
        return 'sent';
      },
    });

    const code = await daemonCommand('stop', deps);

    expect(code).toBe(0);
    expect(terminated).toEqual([LIVE_PID]);
    expect(io.outLines.join('\n')).toContain('已停止');
  });

  /**
   * **等不到它退出，就说等不到——不升级成强杀。**
   *
   * 强杀会中断在途运行，并在只追加的运行记录里留下一条不完整的条目，而没有任何
   * 一处会说。宁可退出码非零、把下一步交给用户。
   */
  it('等不到它退出时报失败，且不再补一刀', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const { deps, io, terminated } = harness(home, {
      terminate: (pid) => {
        terminated.push(pid);
        return 'sent';
      },
    });

    const code = await daemonCommand('stop', deps);

    expect(code).not.toBe(0);
    // 只发过一次，没有第二次（那一次就会是 SIGKILL）。
    expect(terminated).toEqual([LIVE_PID]);
    expect(io.errLines.join('\n').split('\n').length).toBeGreaterThanOrEqual(3);
  });

  it('信号发不出去（那个号归了别人）时说得出下一步', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const { deps, io } = harness(home, { terminate: () => 'denied' });

    const code = await daemonCommand('stop', deps);

    expect(code).not.toBe(0);
    expect(io.errLines.join('\n').split('\n').length).toBeGreaterThanOrEqual(3);
  });

  /** `stop` 停这一次，**不动**开机自启注册。 */
  it('不去碰开机自启注册', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const registrar = recordingRegistrar({
      status: 'absent',
      detail: '没有需要撤销的注册项。',
    });
    const { deps, living } = harness(home, { autostart: registrar });
    living.clear();

    await daemonCommand('stop', deps);

    expect(registrar.calls).toEqual([]);
  });
});

describe('daemon start', () => {
  /**
   * **拉起的是宿主的入口，不是命令行自己。**
   *
   * 这一条是本次收编的判据本身。指回 `topos daemon start` 那一刻，机器上就又有了
   * 两套互不知情的后台服务，而现象是壳成功 spawn、子进程打印「已启动」、然后壳
   * 轮询 30 秒超时——比"拉不起来"难查得多。
   */
  it('拉起来的那条命令里没有 daemon 也没有 start', () => {
    const built = hostLaunchCommand(
      { program: '/opt/node', leading: ['/opt/sidecar/bin/topos-host.mjs'] },
      '/tmp/topos-home',
    );

    expect(built.program).toBe('/opt/node');
    expect(built.args).toEqual(['/opt/sidecar/bin/topos-host.mjs', '--home', '/tmp/topos-home']);
    expect(built.args.some((one) => one === 'daemon' || one === 'start')).toBe(false);
    // 壳在哪儿读记录，后台服务就得往哪儿写。
    expect(built.env.TOPOS_HOME).toBe('/tmp/topos-home');
  });

  it('没有在跑的那一个时，把宿主拉起来并把它的退出码交回去', async () => {
    const home = await tempHome();
    const { deps } = harness(home, {
      launch: () => Promise.resolve({ ok: true, code: 3 }),
    });

    const code = await daemonCommand('start', deps);

    expect(code).toBe(3);
  });

  /**
   * **"起不来"不是一个退出码**——那时压根没有进程给得出退出码。
   *
   * 这条路上最真实的成因是安装不完整（包里没有后台服务的程序文件），因此那句话的
   * 最后一段必须给出一条用户此刻真的做得到的动作，而不是"请查看日志"。
   */
  it('程序文件找不到时说得出下一步，而不是报一个假的退出码', async () => {
    const home = await tempHome();
    const { deps, io } = harness(home, {
      launch: () => Promise.resolve({ ok: false, detail: 'spawn topos-host ENOENT' }),
    });

    const code = await daemonCommand('start', deps);

    expect(code).not.toBe(0);
    expect(io.errLines.join('\n').split('\n').length).toBeGreaterThanOrEqual(3);
    // 那条出路必须说得出来：自定义安装位置怎么指过去。
    expect(io.errLines.join('\n')).toContain('TOPOS_HOST_ENTRY');
  });

  it('把本次解析出的数据根交给它', async () => {
    const home = await tempHome();
    const { deps, launched } = harness(home);

    await daemonCommand('start', deps);

    expect(launched).toEqual([{ home }]);
  });

  /**
   * **已经有一个在跑就不拉第二个。**
   *
   * 这是一次**尽力而为的检查，不是锁**：读完到拉起之间有一段窗口，两条命令同时
   * 敲下去仍然可能都通过。真正的互斥只能长在后台服务自己身上，这条如实记在
   * 被测文件的注释里，不在这里假装它是锁。
   */
  it('已经有一个在跑时拒绝，并说清怎么看它、怎么停它', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const { deps, io, launched } = harness(home);

    const code = await daemonCommand('start', deps);

    expect(code).not.toBe(0);
    expect(launched).toEqual([]);
    expect(io.errLines.join('\n').split('\n').length).toBeGreaterThanOrEqual(3);
  });

  it('记录还在但进程已经没了，照样拉起', async () => {
    const home = await tempHome();
    await writeEndpoint(home);
    const { deps, launched, living } = harness(home);
    living.clear();

    const code = await daemonCommand('start', deps);

    expect(code).toBe(0);
    expect(launched).toEqual([{ home }]);
  });
});

describe('daemon uninstall', () => {
  /**
   * **先撤注册，再停服务。**
   *
   * 反过来的话，平台的自启机制（launchd `KeepAlive` / systemd `Restart=`）会在我们
   * 停掉它的那一刻立刻把它拉起来。
   */
  it('先撤销注册再停止服务', async () => {
    const home = await tempHome();
    const registrar = recordingRegistrar({
      status: 'revoked',
      detail: '已撤销。',
    });
    const order: string[] = [];
    const { deps } = harness(home, {
      autostart: {
        revoke: async () => {
          order.push('revoke');
          return registrar.revoke();
        },
      },
      terminate: (pid) => {
        order.push('terminate');
        void pid;
        return 'gone';
      },
    });
    await writeEndpoint(home);

    await daemonCommand('uninstall', deps);

    expect(order[0]).toBe('revoke');
  });

  it('撤不掉注册时退出码非零，并说清它下次登录还会回来', async () => {
    const home = await tempHome();
    const { deps, io } = harness(home, {
      autostart: recordingRegistrar({
        status: 'unavailable',
        detail: '无法确认。',
      }),
    });

    const code = await daemonCommand('uninstall', deps);

    expect(code).not.toBe(0);
    expect(io.errLines.join('\n').split('\n').length).toBeGreaterThanOrEqual(3);
  });

  it('本平台缺省注册器：没有需要撤销的注册项不算失败', async () => {
    const home = await tempHome();
    const { deps } = harness(home, { autostart: autostartRegistrarFor('darwin') });

    expect(await daemonCommand('uninstall', deps)).toBe(0);
  });
});

describe('命令面接线', () => {
  it('四个子命令都解析得出来，且缺动作是参数错误', () => {
    for (const action of DAEMON_ACTIONS) {
      expect(parseArgs(['daemon', action])).toEqual({ kind: 'daemon', action });
    }
    expect(parseArgs(['daemon']).kind).toBe('usage-error');
  });

  /** Wire：`dispatch` 上真的接着它，且接线把数据根交了下去。 */
  it('dispatch 把 daemon status 交到这一层', async () => {
    const home = await tempHome();
    const io = captureIo();

    const code = await dispatch(parseArgs(['daemon', 'status']), {
      io,
      env: { TOPOS_HOME: home },
      daemon: { alive: () => false },
    });

    expect(code).not.toBe(0);
    expect(io.outLines.join('\n')).toContain('未在运行');
  });
});
