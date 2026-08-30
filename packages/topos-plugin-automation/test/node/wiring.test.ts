/**
 * 组合根那一侧的装配：**一个「数据根 + 用户」一份 store**，以及"后台服务在不在"
 * 的四档翻译。
 *
 * ## 为什么"同一个引用"这件事值得一条用例
 *
 * `automationStoreFor` 的缓存不是为了省开销。`store.ts` 文件头第二条写着：
 * "同一个窗口只认领得到一次"今天唯一的依据是 `claimRun` 的**进程内串行队列**，
 * 而那条队列挂在 store 实例上。每次调用现造一个的话，调度主循环与模型手里的工具
 * 会各排各的队，谁也拦不住谁——**同一次触发被执行两次，而运行记录上看得见两条
 * 一模一样的认领，没有任何一处说得出为什么**。
 *
 * 断的是 `toBe`（引用相等）而不是 `toEqual`：两个各自独立、内容相同的 store 在
 * `toEqual` 下分不出来，而它们正是这条规矩要防的东西。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { daemonHeartbeatPath, serializeHeartbeat } from '@topos/core/health';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  SCHEDULER_SILENT,
  automationStoreFor,
  automationTimeZone,
  captureAutomationDowntime,
  resolveSchedulerStatus,
  type AutomationSchedulerStatus,
} from '@/node/wiring.js';

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

async function home(): Promise<ProcessContext> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-wiring-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  return ctx;
}

describe('一个「数据根 + 用户」一份 store', () => {
  it('同一对坐标取两次，拿到的是同一个实例——串行队列因此只有一条', async () => {
    const ctx = await home();

    expect(automationStoreFor(ctx, 'local')).toBe(automationStoreFor(ctx, 'local'));
  });

  /**
   * **键是两样东西，不是一样。** `ProcessContext` 上没有 `userId`（用户是它下面的
   * 一层），只按数据根缓存的话，两个用户会共用同一份 store——而那份 store 的
   * `userId` 是造它时钉死的，于是后来的那个用户读写的是别人的任务目录。
   */
  it('同一个数据根、不同用户：两份不同的 store', async () => {
    const ctx = await home();

    expect(automationStoreFor(ctx, 'alice')).not.toBe(automationStoreFor(ctx, 'bob'));
  });

  it('不同数据根上的同一个用户也是两份', async () => {
    const one = await home();
    const other = await home();

    expect(automationStoreFor(one, 'local')).not.toBe(automationStoreFor(other, 'local'));
  });

  /**
   * **同一个进程里加载了两份本模块时，两份看到的仍是同一张表。**
   *
   * 这不是假想：本包在仓里就有两份字节（工作区里这一份，与
   * `topos-desktop/src-tauri/sidecar/node_modules/@topos/plugin-automation/dist/` 那份
   * 内嵌副本），任何一次让两份同时进同一个进程的解析都会让"模块级一张表"变成两张。
   * 而那时的现象是**没有现象**：调度主循环拿甲表那个 store、模型手里的工具拿乙表那个，
   * 两条串行队列各排各的，同一个触发窗口被认领两次、任务执行两遍，沿途一处都不报错。
   *
   * `vi.resetModules()` + 一次动态 import 造出来的正是"第二份副本"：模块被重新求值，
   * 模块级的那些闭包变量全是新的。判据仍是 `toBe`——两份副本交出**同一个实例**。
   */
  it('模块被加载两次时，两份副本交出的仍是同一个实例', async () => {
    const ctx = await home();
    const first = automationStoreFor(ctx, 'local');
    vi.resetModules();
    const second: typeof import('@/node/wiring.js') = await import('@/node/wiring.js');

    expect(second.automationStoreFor(ctx, 'local')).toBe(first);
  });

  /** 落点真的分得开：一个用户写下的任务，另一个用户列不出来。 */
  it('两个用户各写各的，互相看不见', async () => {
    const ctx = await home();
    const task = {
      taskId: 'daily',
      name: '每日汇总',
      enabled: false,
      prompt: '汇总昨天的进展',
      approvedMode: 'read-only',
      timeZone: 'UTC',
      graceSeconds: 300,
      effectiveRange: { fromDate: null, untilDate: null },
      trigger: { kind: 'once', atEpochMs: 1_788_224_400_000 },
    } as const;

    await automationStoreFor(ctx, 'alice').writeTask(task);

    expect(await automationStoreFor(ctx, 'bob').listTasks()).toEqual([]);
    expect((await automationStoreFor(ctx, 'alice').listTasks()).map((one) => one.taskId)).toEqual([
      'daily',
    ]);
  });
});

describe('后台服务在不在：任何岔子都不许翻成"在跑"', () => {
  it('没有提供方时报"本进程没有"，而不是"停了"也不是"在跑"', async () => {
    expect((await resolveSchedulerStatus(undefined)).state).toBe('unavailable');
  });

  it('探针答得上来就如实转述，一个字不改写', async () => {
    const said: AutomationSchedulerStatus = { state: 'running', detail: '后台服务运行正常。' };

    expect(await resolveSchedulerStatus(() => said)).toBe(said);
  });

  it('探针抛错落在 unhealthy——不是 stopped，真相是不知道', async () => {
    const status = await resolveSchedulerStatus(() => {
      throw new Error('探针炸了');
    });

    expect(status).toBe(SCHEDULER_SILENT);
    expect(status.state).toBe('unhealthy');
  });

  /**
   * **那条错要有个出口，否则 `SCHEDULER_SILENT` 指向一个什么都不会显示的页面。**
   *
   * 那一档的第三段把用户送去「设置 → 诊断」。在这个出口存在之前，探针抛出来的那条错
   * 被这里的 `catch` 整个丢掉、一个字都不落盘——用户照着指引去看，看到的是"未发现
   * 问题"，而定时任务确实没在跑。**指错地方比不指更糟**：它把用户唯一的下一步也
   * 消耗掉了。
   *
   * 判据落在**原始错误本身**（`toBe`）而不是"被调过一次"：转述、包一层、只取
   * `message`，都会把排障真正需要的那些（错误类型、`cause`、栈）丢在这一层。
   */
  it('探针抛的那条原始错误从出口出去，一个字不改写', async () => {
    const thrown = new Error('探针炸了');
    const seen: unknown[] = [];

    const status = await resolveSchedulerStatus(
      () => {
        throw thrown;
      },
      (error) => seen.push(error),
    );

    expect(seen).toEqual([thrown]);
    // 出口不改判定：这一档仍然是"答不上来"，不是一次失败。
    expect(status).toBe(SCHEDULER_SILENT);
  });

  it('探针答得上来时那个出口一次都不响', async () => {
    const seen: unknown[] = [];

    await resolveSchedulerStatus(
      () => ({ state: 'running', detail: '后台服务运行正常。' }),
      (error) => seen.push(error),
    );

    expect(seen).toEqual([]);
  });

  /**
   * **"本进程没装探针"不是一次故障。** 那一档是装配决定（命令行那一路今天就走它），
   * 往排障日志里塞一条错会让一个完全正常的进程每次都留一条假线索。
   */
  it('压根没有探针时那个出口也不响——没装不是出错', async () => {
    const seen: unknown[] = [];

    await resolveSchedulerStatus(undefined, (error) => seen.push(error));

    expect(seen).toEqual([]);
  });
});

/**
 * 本机报出来的时区名换成 `reported`，然后问一次 `automationTimeZone()`。
 *
 * **只能这么测。** 那个函数读的是 `Intl.DateTimeFormat().resolvedOptions().timeZone`，
 * 而兜底那一支要求这台机器报不出时区——真实机器上（尤其是开发机）它永远报得出，
 * 于是那一支在真实环境里不可达。替身用完当场撤，不留给同文件后面的用例。
 */
function timeZoneWhenHostSays(reported: unknown): string {
  const spy = vi.spyOn(Intl, 'DateTimeFormat').mockReturnValue({
    resolvedOptions: () => ({ timeZone: reported }),
  } as unknown as Intl.DateTimeFormat);
  try {
    return automationTimeZone();
  } finally {
    spy.mockRestore();
  }
}

describe('系统时区', () => {
  it('时区读得回一个 Intl 认得的名字', () => {
    const name = automationTimeZone();

    // 判据是"它真的能用来解释时刻"，不是它等于某个字面量——后者在两台机器上是两个答案。
    expect(() => Intl.DateTimeFormat('en-US', { timeZone: name })).not.toThrow();
  });

  /**
   * **报得出来的时候就要用它，不许一律退 UTC。**
   *
   * 少了这一条，一个 `return 'UTC'` 的实现照样绿（上一条也拦不住：`'UTC'` 是个
   * Intl 认得的名字）。而这个读数会**参与落盘**（`store.ts` 的 `readTimeZone` 补上
   * 之后写回文档），一次退错的兜底会把用户在北京时间九点的晨报永久钉在 UTC 九点，
   * 而文档上白纸黑字写着 `UTC`，没有任何一处说得出它当初为什么是这个值。
   */
  it('本机报得出时区名时，原样用它', () => {
    expect(timeZoneWhenHostSays('Asia/Shanghai')).toBe('Asia/Shanghai');
  });

  /**
   * **一台连时区都报不出的机器上退到 UTC，而不是把这一格留空。**
   *
   * 空串会一路写进任务文档，此后每一次判定都拿它去问 `Intl`——那是一次抛错，
   * 于是整个「定时任务」页打不开。退到一个**明写在文档里**的 UTC，任务照跑，
   * 而用户看得见它跑在哪个时区上（文件头第一节的原话）。
   *
   * 界面那一侧另有一份同样的兜底（`topos-app/src/automation-time.ts`），
   * 两边必须退同一个：一边 UTC、一边别的，同一台机器上同一条任务会被算到两个时刻。
   */
  it('本机报出空串时退到 UTC', () => {
    expect(timeZoneWhenHostSays('')).toBe('UTC');
  });

  it('本机压根没这一格时同样退到 UTC，而不是抛出去', () => {
    expect(timeZoneWhenHostSays(undefined)).toBe('UTC');
  });
});

describe('「应用最后一次运行到什么时候」', () => {
  const SEP1_0730_UTC = Date.UTC(2026, 8, 1, 7, 30, 0);
  const SEP3_0900_UTC = Date.UTC(2026, 8, 3, 9, 0, 0);

  /** 往数据根上落一份心跳，`beatEpochMs` 就是"最后一次活着"的那一刻。 */
  const seedHeartbeat = (dir: string, beatEpochMs: number): Promise<void> =>
    writeFile(
      daemonHeartbeatPath(dir),
      serializeHeartbeat({
        version: 1,
        pid: process.pid,
        startedEpochMs: beatEpochMs - 3_600_000,
        beatEpochMs,
        lastScheduledEpochMs: beatEpochMs - 1_000,
        supervision: 'on-demand',
        beatIntervalMs: 5_000,
        scheduleIntervalMs: 30_000,
        lifecycle: 'running',
      }),
      'utf8',
    );

  it('心跳文件里的最后一拍就是那个起点', async () => {
    const ctx = await home();
    await seedHeartbeat(ctx.home, SEP1_0730_UTC);

    expect(captureAutomationDowntime(ctx.home)()).toEqual({ lastAliveEpochMs: SEP1_0730_UTC });
  });

  /**
   * **这个函数存在的全部理由**（`captureAutomationDowntime` 上那段注释的原话）。
   *
   * 后台服务起来之后第一件事就是拍一拍，于是等到 `automation.list` 被调时，盘上那份
   * 心跳记的已经是**本次运行**的时刻。现读现算拿到的起点恒等于"刚刚"，错过次数因此
   * 恒为 0——一句每次都说得出口、每次都是假的好消息。
   *
   * 判据必须落在**捕获之后盘上被盖掉**这一刻：只测"没有心跳时缺席"的话，把实现改成
   * `() => lastAliveIn(home)`（每次现读）照样全绿，而那正是这个函数被写出来要避免的
   * 东西。
   */
  it('捕获之后心跳被本次运行盖掉，读数仍停在上一次那个时刻', async () => {
    const ctx = await home();
    await seedHeartbeat(ctx.home, SEP1_0730_UTC);
    const probe = captureAutomationDowntime(ctx.home);

    await seedHeartbeat(ctx.home, SEP3_0900_UTC);

    expect(probe()).toEqual({ lastAliveEpochMs: SEP1_0730_UTC });
  });

  /**
   * **"不知道"不许被翻成"零次"。** 数据根上一份心跳都没有时这个读数必须缺席——
   * 给一个 0 的意思是"一次都没错过"，那是一句凭空的好消息。
   */
  it('盘上没有心跳记录时，读数缺席而不是 0', async () => {
    const ctx = await home();

    expect(captureAutomationDowntime(ctx.home)()).toBeUndefined();
  });

  /** 文件在、但内容读不懂（改坏了、版本对不上）同样是"答不出来"，不是 0。 */
  it('心跳文件读不懂时读数同样缺席', async () => {
    const ctx = await home();
    await writeFile(daemonHeartbeatPath(ctx.home), '{ 不是心跳', 'utf8');

    expect(captureAutomationDowntime(ctx.home)()).toBeUndefined();
  });
});
