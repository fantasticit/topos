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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { automationHealthDetail } from '@/node/health.js';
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

/**
 * **那一格被别的东西占着时，降级成"不共享"，而不是当场炸。**
 *
 * `Symbol.for` 的名字是一个全进程共享的字符串键，谁都写得进去。校验之前那句裸 `as`
 * 的后果是：另一个版本（或任何别的东西）往同名槽里塞了别的形状，`stores.get(process)`
 * 会以一条**读不懂的 TypeError** 炸在装配期——那一刻用户什么都还没做，整个进程起不来。
 *
 * 但降级本身是有代价的：退回"每份副本各一张表"的那一刻，"同一个窗口只认领得到一次"
 * 这条保证就没了（上一个 describe 守的正是它）。所以这一档**必须留一条痕**——
 * 静默降级的现象仍然是**没有现象**：同一条任务执行两遍，而没有任何一处说得出为什么。
 */
describe('共享缓存那一格被别的东西占着时', () => {
  const SLOT = Symbol.for('topos.plugin-automation.stores.v1');

  /** 冒名顶替的那位。**类名取一个别处不会出现的**：痕里报不报得出占位者，判据就是它。 */
  class Impostor {}

  type Slots = Record<symbol, unknown>;
  const slots = (): Slots => globalThis as unknown as Slots;

  let saved: unknown;

  beforeEach(() => {
    saved = slots()[SLOT];
  });

  afterEach(() => {
    // 这一格是全进程共享的，用完必须还原，否则后面每一个用例都在降级档上跑。
    if (saved === undefined) {
      delete slots()[SLOT];
    } else {
      slots()[SLOT] = saved;
    }
  });

  /**
   * 一份**新的模块副本**。每条用例各要一份：「同一档只说一次」的那点记忆挂在模块上，
   * 共用一份副本的话，第二条用例看到的是上一条留下的沉默。
   */
  async function freshWiring(): Promise<typeof import('@/node/wiring.js')> {
    vi.resetModules();
    return await import('@/node/wiring.js');
  }

  it('不炸：照样交得出 store，而且本副本内仍然只有一张表', async () => {
    const ctx = await home();
    slots()[SLOT] = new Impostor();
    const wiring = await freshWiring();

    const store = wiring.automationStoreFor(ctx, 'local', () => undefined);

    expect(wiring.automationStoreFor(ctx, 'local', () => undefined)).toBe(store);
  });

  /**
   * 判据不是"响了一声"，是**这条痕报不报得出占着那一格的是什么**。一句泛化的
   * 「缓存不可用」让排障的人无从下手：他要知道的正是那里躺着的是谁。
   */
  it('留一条痕，并且报得出占着那一格的是什么', async () => {
    const ctx = await home();
    slots()[SLOT] = new Impostor();
    const said: string[] = [];
    const wiring = await freshWiring();

    wiring.automationStoreFor(ctx, 'local', (line) => said.push(line));

    expect({ lines: said.length, names: said[0]?.includes('Impostor') }).toEqual({
      lines: 1,
      names: true,
    });
  });

  /**
   * **痕不许变成噪音。** 这个函数在每一轮装配、调度循环每一拍上都会被调；一次一条的话，
   * 五 MiB 的轮转日志几天就被同一句话挤满，而别的线索一起没了。
   */
  it('装配每一轮都会调它，同一档只说一次', async () => {
    const ctx = await home();
    slots()[SLOT] = new Impostor();
    const said: string[] = [];
    const wiring = await freshWiring();

    for (let round = 0; round < 3; round += 1) {
      wiring.automationStoreFor(ctx, 'local', (line) => said.push(line));
    }

    expect(said).toHaveLength(1);
  });

  /**
   * **不去覆盖别人写在那一格里的东西。** 顶回去的话，两个版本会轮流把对方的表踢掉，
   * 于是"同一个窗口只认领得到一次"在两边都不成立，而且谁也不知道自己被顶过。
   */
  it('不去覆盖别人写在那一格里的东西', async () => {
    const ctx = await home();
    const impostor = new Impostor();
    slots()[SLOT] = impostor;
    const wiring = await freshWiring();

    wiring.automationStoreFor(ctx, 'local', () => undefined);

    expect(slots()[SLOT]).toBe(impostor);
  });

  it('那一格空着或已经是本表时，一行痕都不留', async () => {
    const ctx = await home();
    delete slots()[SLOT];
    const said: string[] = [];
    const wiring = await freshWiring();

    // 第一次把表建进那一格，第二次走的是"那一格已经是本表"那条路。
    wiring.automationStoreFor(ctx, 'local', (line) => said.push(line));
    wiring.automationStoreFor(ctx, 'local', (line) => said.push(line));

    expect(said).toEqual([]);
  });

  /**
   * **调用方不接落点时那条痕不许消失。**
   *
   * 产线上今天一个调用点都没接（两个组合根都只递两个参数）。缺省若是一句空函数，
   * 上面那几条照样全绿，而降级在真实进程里依旧是静默的——那正是这一格要防的东西。
   * 替身用完当场撤，不留给同文件后面的用例。
   */
  it('调用方不接落点时，缺省仍然写到 stderr', async () => {
    const ctx = await home();
    slots()[SLOT] = new Impostor();
    const wiring = await freshWiring();
    const written: string[] = [];
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown): boolean => {
      written.push(String(chunk));
      return true;
    });

    try {
      wiring.automationStoreFor(ctx, 'local');
    } finally {
      spy.mockRestore();
    }

    expect(written.some((line) => line.includes('Impostor'))).toBe(true);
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
 * **这两句话两个组合根都在念，所以一句都不许焊在某一种宿主上。**
 *
 * `SCHEDULER_ABSENT` 上一轮已经为这件事改过一次（`781ad8b`），而隔壁的
 * `SCHEDULER_SILENT` 当时没跟上：它把用户送去「设置 → 诊断」，还请他"退出并重新打开
 * 应用"。命令行那一侧**也装了探针**（`topos-cli` 的 `automation-scheduler.ts`），
 * 于是这句话会念给一个既没有应用可以重开、也没有那个屏幕可以打开的人听。
 *
 * 同一条规矩在本包里连改三轮才补齐，因此现在由用例扫，不再靠人记得。
 * `health.test.ts` 已经为 `automationHealthDetail` 产出的那八句立了同形的两条，
 * 但那份扫描够不到这里的常量——**词表逐条搬过来，扫描函数不跨文件引**。
 */
describe('后台服务那几档的说法：两个组合根念的是同一份', () => {
  /** 搬自 `health.test.ts` 的 `HOST_BOUND_WORDS`。 */
  const HOST_BOUND_WORDS = ['应用', '窗口', '终端', '命令行', '桌面'] as const;
  /** 界面导航路径的写法：本仓一律拿它串起来（「设置 → 诊断」）。 */
  const UI_PATH_ARROW = '→';
  /** 「这一层从不请用户去配置什么」。判的不是同一件事，因此与上面那张表分开。 */
  const SETTING_WORDS = ['设置'] as const;

  /**
   * 这个文件产得出来的每一句。**`unavailable` 那一档走真路子拿**（它没有导出，
   * 而"没有提供方"正是它唯一的来路），不手搓一个同名常量。
   */
  const everySaying = async (): Promise<readonly string[]> => [
    (await resolveSchedulerStatus(undefined)).detail,
    SCHEDULER_SILENT.detail,
  ];

  it('每一档都不许焊在某一种宿主上', async () => {
    const stuck = (await everySaying()).filter(
      (said) =>
        said.includes(UI_PATH_ARROW) || HOST_BOUND_WORDS.some((word) => said.includes(word)),
    );

    expect(stuck).toStrictEqual([]);
  });

  it('每一档都不许暗示有一个开关可以配', async () => {
    const implied = (await everySaying()).filter((said) =>
      SETTING_WORDS.some((word) => said.includes(word)),
    );

    expect(implied).toStrictEqual([]);
  });

  /**
   * **拿掉指路之后，"要发生什么它才会好"那半句还得在。**
   *
   * 上面两条只管"别指名宿主"，而满足它们最省事的办法是把那半句整个删掉——用户于是
   * 读到一句纯粹的坏消息，`rules/user-facing-copy.md` 那条判据（读完知不知道下一步该
   * 做什么）当场塌掉，而没有任何一处会红。
   *
   * 判据钉在**与健康判定那一档逐字相同**上，不钉措辞：「探针答不上来」与健康判定的
   * `unreadable`（读不回来运行状态）是同一件事在两层上现形，而本常量上面那段注释记着
   * 它被抄成两份之后的下场——前半句逐字相同、后半句已经分叉，用户读到哪一句取决于是
   * 哪一层先答不上来。第一句各说各的处境（一个是探针炸了，一个是读不动心跳），
   * **第一句之后必须一个字都不差**。
   */
  it('「答不上来」这一档：第一句之后与健康判定那一档逐字相同，且不是一段空白', () => {
    const tailOf = (said: string): string => said.slice(said.indexOf('。') + 1);

    const tail = tailOf(SCHEDULER_SILENT.detail);

    expect({
      same:
        tail === tailOf(automationHealthDetail({ reason: 'unreadable', supervision: 'unknown' })),
      empty: tail.length === 0,
    }).toEqual({ same: true, empty: false });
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
