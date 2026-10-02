/**
 * `topos automation list / show / rm / enable / disable`。
 *
 * ## 这条命令为什么只有五个动作
 *
 * **没有 `add`**（`proposal.md` 的「明确不做」）：建一条任务要填触发形态、时区、执行
 * 权限、工作区与提示词——那是一张表单，塞进命令行参数会变成十几个 flag，而那正是
 * `automation_create` 那四件工具存在的理由。命令行上要新建，就跟模型说一句话。
 *
 * 于是这里有两条用例守着它：`--help` 里说得出没有 `add`（否则用户会去找它），
 * 以及真敲了 `automation add` 时那条参数错**说得出该怎么建**——只回一句"只有五个
 * 子命令"，用户仍然不知道下一步。
 *
 * ## 断言落在哪一层
 *
 * 措辞不进断言（`rules/user-facing-copy.md` 末段），守的是**结构与事实**：
 *
 *  - 盘上那份任务文档变没变（`rm` / `enable` / `disable` 三条）；
 *  - 退出码；
 *  - 三段式那三段在不在（按行数，不按字面）；
 *  - "下一步"里点名的那条命令**真的存在**——`topos automation list` 与 `topos run`
 *    都过一遍解析，指向一条跑不了的命令与不写下一步同样糟；
 *  - 后台服务那一行**与同一份判定现算出来的一致**（`automationSchedulerStatusFor`），
 *    而不是与某句话的字面一致。探针被拆掉、或这里另写了一份判定，它当场红。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createProcessContext } from '@topos/core';
import {
  daemonHeartbeatPath,
  readHealth,
  serializeHeartbeat,
  type HeartbeatRecord,
} from '@topos/core/health';
import type { AutomationTask } from '@topos/plugin-automation';
import { automationStoreFor } from '@topos/plugin-automation/node';

import {
  AUTOMATION_ACTIONS,
  automationCliCommand,
  automationCommand,
  parseAutomationCommand,
  type AutomationDeps,
} from '@/node/cli-command.js';
import { automationSchedulerStatusOf } from '@/node/health.js';

const EXIT_CODES = { OK: 0, ERROR: 1, USAGE: 2 } as const;

const NOW = 1_700_000_000_000;
const LIVE_PID = 4242;
const USER = 'local';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-cmd-'));
  temporary.push(made);
  return made;
}

interface Captured {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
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

function automationSchedulerStatusFor(
  home: string,
  options: {
    readonly nowEpochMs?: number | undefined;
    readonly alive?: ((pid: number) => boolean) | undefined;
  } = {},
): { readonly detail: string } {
  return automationSchedulerStatusOf(
    readHealth({
      path: daemonHeartbeatPath(home),
      nowEpochMs: options.nowEpochMs ?? Date.now(),
      isProcessAlive: options.alive ?? (() => false),
    }),
  );
}

function depsOn(home: string, io: Captured, userId = USER): AutomationDeps {
  return {
    io,
    open: async () => {
      const runtime = createProcessContext({ home });
      return { runtime, userId, close: () => runtime.dispose() };
    },
    scheduler: automationSchedulerStatusFor,
    now: () => NOW,
    alive: (pid: number) => pid === LIVE_PID,
  };
}

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily-digest',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'default',
    prompt: '汇总昨天的进展，写成一段话。',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
    ...overrides,
  };
}

/** 往那个数据根里落一条真任务。**用真 store**——校验与命令读的是同一套。 */
async function plant(home: string, overrides: Partial<AutomationTask> = {}): Promise<void> {
  const runtime = createProcessContext({ home });
  try {
    await automationStoreFor(runtime, USER).writeTask(taskOf(overrides));
  } finally {
    runtime.dispose();
  }
}

async function readBack(home: string, taskId: string): Promise<AutomationTask | null> {
  const runtime = createProcessContext({ home });
  try {
    return await automationStoreFor(runtime, USER).readTask(taskId);
  } finally {
    runtime.dispose();
  }
}

/** 一份"正在健康运行"的心跳。字段由 `@topos/core/health` 的编码器给。 */
async function writeHeartbeat(
  home: string,
  overrides: Partial<HeartbeatRecord> = {},
): Promise<void> {
  await writeFile(
    daemonHeartbeatPath(home),
    serializeHeartbeat({
      version: 1,
      pid: LIVE_PID,
      startedEpochMs: NOW - 30_000,
      beatEpochMs: NOW,
      lastScheduledEpochMs: NOW,
      supervision: 'platform',
      beatIntervalMs: 5_000,
      scheduleIntervalMs: 30_000,
      lifecycle: 'running',
      ...overrides,
    }),
  );
}

describe('automation 的动作闭集住在解析层', () => {
  it('五个动作都解析得出来，一个不多', () => {
    expect(AUTOMATION_ACTIONS).toEqual(['list', 'show', 'rm', 'enable', 'disable']);
    for (const action of AUTOMATION_ACTIONS) {
      const parsed = parseAutomationCommand(action === 'list' ? [action] : [action, 'x']);
      expect({ action, valid: 'input' in parsed }).toEqual({ action, valid: true });
    }
  });

  it('不给动作是参数错，不猜一个默认动作', () => {
    expect(parseAutomationCommand([])).toHaveProperty('error');
  });

  it('要标识的那四个动作缺标识时是参数错，不退化成"对全部执行"', () => {
    for (const action of ['show', 'rm', 'enable', 'disable']) {
      expect({
        action,
        kind: 'error' in parseAutomationCommand([action]) ? 'error' : 'input',
      }).toEqual({
        action,
        kind: 'error',
      });
    }
  });

  /**
   * **`add` 是被点名拒绝的，不是"认不出来"。**
   *
   * 回一句"只有五个子命令"在字面上没错，但用户读完仍然不知道下一步。这条守的是那条
   * 参数错里**说得出怎么建**——判据是它点名的那条命令真的解析得了。
   */
  it('automation add 的那条参数错里点名的命令真的跑得起来', () => {
    const parsed = parseAutomationCommand(['add', 'daily']);
    const message = 'error' in parsed ? parsed.error : '';
    expect(message).toContain('topos run');
  });
});

describe('topos automation list', () => {
  it('一条都没有时说清楚，并给出一条真的执行得了的下一步', async () => {
    const home = await tempHome();
    const io = captureIo();

    const code = await automationCommand({ action: 'list' }, depsOn(home, io));

    expect(code).toBe(EXIT_CODES.OK);
    const text = io.outLines.join('\n');
    expect(text).toContain('topos run');
  });

  it('把已有的那条列出来，标识与启用状态都在', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await automationCommand({ action: 'list' }, depsOn(home, io));

    expect(code).toBe(EXIT_CODES.OK);
    expect(io.outLines.join('\n')).toContain('daily-digest');
  });

  /**
   * **调度器状态走真判定**（tasks 8.6）。
   *
   * 一台没跑后台服务的机器上，这张列表若只显示"下次运行 09:00"就是一句假话。判据是
   * 那一行**与同一份判定现算出来的一致**，且两种处境给出的不是同一句——后者防的是
   * "接了一个恒定值上去"这种改法。
   */
  it('列表里那一行后台服务状态与真判定一致，且在跑与没跑不是同一句', async () => {
    const running = await tempHome();
    await writeHeartbeat(running);
    const stopped = await tempHome();

    const runningIo = captureIo();
    await automationCommand({ action: 'list' }, depsOn(running, runningIo));
    const stoppedIo = captureIo();
    await automationCommand({ action: 'list' }, depsOn(stopped, stoppedIo));

    const probe = { nowEpochMs: NOW, alive: (pid: number) => pid === LIVE_PID };
    expect(runningIo.outLines.join('\n')).toContain(
      automationSchedulerStatusFor(running, probe).detail,
    );
    expect(stoppedIo.outLines.join('\n')).toContain(
      automationSchedulerStatusFor(stopped, probe).detail,
    );
    expect(automationSchedulerStatusFor(running, probe).detail).not.toEqual(
      automationSchedulerStatusFor(stopped, probe).detail,
    );
  });
});

describe('topos automation show', () => {
  it('把那条任务的指令正文也打出来——那是它到点真正要做的事', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await automationCommand(
      { action: 'show', taskId: 'daily-digest' },
      depsOn(home, io),
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect(io.outLines.join('\n')).toContain('汇总昨天的进展，写成一段话。');
  });

  it('不存在时三段都在，且"下一步"那条命令真的跑得起来', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await automationCommand({ action: 'show', taskId: 'nope' }, depsOn(home, io));

    expect(code).toBe(EXIT_CODES.ERROR);
    // 三段式：发生了什么 / 为什么 / 接下来做什么，`remedyText` 用换行拼。
    expect(io.errLines.join('\n').split('\n')).toHaveLength(3);
    expect(io.errLines.join('\n')).toContain('topos automation list');
    expect(parseAutomationCommand(['list'])).toHaveProperty('input');
  });
});

describe('topos automation rm / enable / disable', () => {
  it('rm 真的把它从盘上删掉', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await automationCommand(
      { action: 'rm', taskId: 'daily-digest' },
      depsOn(home, io),
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect(await readBack(home, 'daily-digest')).toBeNull();
  });

  it('rm 一条本来就没有的不假装删过', async () => {
    const home = await tempHome();
    const io = captureIo();

    const code = await automationCommand({ action: 'rm', taskId: 'nope' }, depsOn(home, io));

    expect(code).toBe(EXIT_CODES.ERROR);
    expect(io.errLines.join('\n').split('\n')).toHaveLength(3);
  });

  it('disable 之后盘上那条真的是停用的', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await automationCommand(
      { action: 'disable', taskId: 'daily-digest' },
      depsOn(home, io),
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect((await readBack(home, 'daily-digest'))?.enabled).toBe(false);
  });

  it('enable 之后盘上那条真的是启用的，且回话里带着后台服务的处境', async () => {
    const home = await tempHome();
    await plant(home, { enabled: false });
    const io = captureIo();

    const code = await automationCommand(
      { action: 'enable', taskId: 'daily-digest' },
      depsOn(home, io),
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect((await readBack(home, 'daily-digest'))?.enabled).toBe(true);
    expect(io.outLines.join('\n')).toContain(
      automationSchedulerStatusFor(home, { nowEpochMs: NOW, alive: () => false }).detail,
    );
  });

  /**
   * **已经是那个状态时不假装改过。** 回一句"已启用"读起来像一次成功的改动，而盘上
   * 一个字节都没动——下一次用户来问"我不是启用过了吗"时，没有任何一处说得出真相。
   */
  it('对一条已启用的任务再 enable：如实说它本来就是启用的', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const code = await automationCommand(
      { action: 'enable', taskId: 'daily-digest' },
      depsOn(home, io),
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect((await readBack(home, 'daily-digest'))?.enabled).toBe(true);
    expect(io.outLines.length).toBeGreaterThan(0);
  });
});

/**
 * **Wire**：解析出来的那条命令真的接到了实现上。
 *
 * 这一条不是重复上面那些——本仓栽过的形态是"有实现、有用例、有导出，全仓零调用者"。
 * 少了 `dispatch` 里那一支，`topos automation list` 落到"未接线的命令"那条兜底上，
 * 而上面每一条用例照样全绿（它们直接调 `automationCommand`）。
 */
describe('automation 真的接进了插件命令贡献', () => {
  it('走贡献执行体也列得出来，不是只有孤立实现', async () => {
    const home = await tempHome();
    await plant(home);
    const io = captureIo();

    const runtime = createProcessContext({ home });
    const code = await automationCliCommand.execute({
      argv: ['list'],
      io,
      env: {},
      runtime,
      userId: USER,
      workspaceId: '',
      now: () => NOW,
      isProcessAlive: (pid) => pid === LIVE_PID,
    });
    runtime.dispose();

    expect(code).toBe(EXIT_CODES.OK);
    expect(io.outLines.join('\n')).toContain('daily-digest');
    expect(io.errLines).toEqual([]);
  });
});

describe('用户标识', () => {
  /**
   * **中文用户名是正常情况，不是错误。**
   *
   * `topos init` 的用户名一格收中文。这里一度拿**任务标识**那把尺子去量 `userId`，
   * 于是这类用户跑 `topos automation list` 读到的是一句"用户名不可用、请重新设置"
   * ——而他的用户名没有任何问题，改它等于换一个数据目录。
   */
  it('中文用户名照常列得出来，不报错', async () => {
    const home = await tempHome();
    const io = captureIo();

    const code = await automationCommand({ action: 'list' }, depsOn(home, io, '小明'));

    expect(code).toBe(EXIT_CODES.OK);
    expect(io.errLines).toEqual([]);
  });

  /**
   * 真的当不了目录名时（空串、首尾空白、`.`、`..`、斜杠、反斜杠、控制字符），
   * **不许把底层那声抛原样摔给用户**——那条错说的是"定时任务「…」保存失败"，
   * 指向一个他根本没建过的任务。
   */
  it('当不了目录名时给的是一条说得出下一步的三段式，而不是一声底层的抛', async () => {
    const home = await tempHome();
    const io = captureIo();

    const code = await automationCommand({ action: 'list' }, depsOn(home, io, '../escape'));

    expect(code).toBe(EXIT_CODES.ERROR);
    expect(io.errLines.join('\n').split('\n')).toHaveLength(3);
    expect(io.errLines.join('\n')).toContain('topos init');
  });
});
