/**
 * 定时任务的**诊断信息导出**：把排障要用的事实凑成一份文件，让用户发得出来。
 *
 * ## 它是为哪一类问题造的
 *
 * 用户报过一个查不动的现象：「编辑之后旧的还在跑、新的不生效」。那次调查卡在
 * **拿不到现场**——它发生在另一台机器上，而判断"那次编辑到底落盘没有"只需要两样东西：
 * 盘上那份文档的**原始字节**与它的**最后保存时刻**。运行记录里每一条又都带着触发那一刻
 * 的任务定义快照，两相对照就能说清后台服务当时读到的是哪一版。
 *
 * 所以这份包里装的不是"我们觉得有用的摘要"，是**原样的事实**。
 *
 * ## 三条形状上的决定
 *
 * ### 一、落点由宿主定，界面一个路径都不碰
 *
 * 与 `workspace.upload`、`library.reveal` 同一条裁决：界面说得出"我要导一份"，
 * 说不出它该落在盘上的哪里，那也不该由它说——让渲染层传路径进来，等于把「往任意
 * 位置写文件」这个能力交给它。
 *
 * 落在**数据根**而不是工作区：定时任务是用户级的东西，而工作区目录是 agent 读得到
 * 的地方——一份含全部提示词的包不该躺在那儿。
 *
 * ### 二、一次导出一份新文件，不覆盖
 *
 * 文件名带**导出那一刻**的时刻戳。覆盖的坏处不是丢文件，是**用户发给你的那一份与
 * 他机器上此刻那一份不是同一个东西**，而两边都叫同一个名字——排障时没有比这更坏的。
 *
 * ### 三、附加事实读不到就缺席，绝不让整份导出失败
 *
 * 环境自检要跑一遍探测，而它可能出岔子（`readHealth` 那一半自己已经把读盘与解析的
 * 失败吞成了一档判定，包在 `tolerate` 里只是形状一致，不是因为它会抛）。佐证不是主体：
 * 为一个附加字段让整包导不出来，等于把主体那几样（任务原文、运行记录）一起弄丢。
 * 因此它们各自兜住，读不到就在包里如实写一句"这一格没取到"。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { doctorCheck } from '../doctor-check.js';
import { HostError } from '../errors.js';
import { daemonHeartbeatPath, readHealth } from '../health/index.js';
import type { ToposHost } from '../host.js';
import { revealCommandOf, revealPath } from '../reveal.js';

import type { AutomationRawTask, AutomationStore } from './store.js';
import {
  automationSchedulerProbeFor,
  automationStoreFor,
  hostAutomationTimeZone,
  resolveSchedulerStatus,
} from './wiring.js';

/** 诊断包在数据根下的落点目录。**与工作区无关**，理由见文件头第一条。 */
export const DIAGNOSTICS_DIRNAME = 'diagnostics';

/** 包格式的版本。读这份包的人据它判断自己认不认得里面的字段。 */
export const AUTOMATION_BUNDLE_VERSION = 1;

/** 包的种类标记。**写在文件里**：一份 JSON 躺在下载目录里时，它是唯一说得出自己是什么的东西。 */
export const AUTOMATION_BUNDLE_KIND = 'topos.automation.diagnostics';

export interface AutomationExportReceipt {
  /** 这份包落在哪。**界面原样显示它**，不自己拼路径。 */
  readonly path: string;
  readonly taskCount: number;
  readonly runCount: number;
}

/** 导出与揭示这两件事。**由宿主装配**（`automation-rpc.ts`），控制面自己不认识文件系统。 */
export interface AutomationDiagnosticsPort {
  export(): Promise<AutomationExportReceipt>;
  reveal(): Promise<{ readonly path: string }>;
}

interface BundleEnvironment {
  readonly platform: string;
  readonly nodeVersion: string;
  readonly hostTimeZone: string;
  readonly nowEpochMs: number;
  readonly home: string;
  readonly userId: string;
  readonly pid: number;
}

/**
 * 一份诊断包。**字段名就是它在文件里的样子**——读这份包的人（以及将来写解析器的人）
 * 看的就是这个类型。
 */
export interface AutomationBundle {
  readonly kind: string;
  readonly version: number;
  readonly exportedAt: number;
  readonly environment: BundleEnvironment;
  /** 环境自检那三项。取不到时是一句说明，不是一个假的通过。 */
  readonly doctor: unknown;
  /** 后台服务此刻的处境（`AutomationSchedulerStatus`）。 */
  readonly scheduler: unknown;
  /** 心跳记录的原样判定。没有后台服务时是"读不到"那一档。 */
  readonly heartbeat: unknown;
  readonly tasks: readonly ExportedTask[];
  readonly runs: readonly ExportedRuns[];
}

/**
 * 一条任务的运行记录。
 *
 * **读不出来时 `records` 是空的，说明落在 `note` 上**——曾经把那句说明塞进 `records`
 * 数组里，于是读包的人（以及将来那个解析器）看到的是"这条任务有 1 条运行记录"，
 * 得逐条翻找有没有 `note` 才发现它根本不是记录。
 *
 * 那个形状还打破了 `bundleOf` 亲口立的规矩：回执上的计数不把那条说明算进去，
 * 而文件里的数组却有一个元素——正是"屏幕上的数字与文件里的条数对不上"，
 * 而排障的人拿的就是这两样互相印证。
 */
export interface ExportedRuns {
  readonly taskId: string;
  readonly records: readonly unknown[];
  /** 这条任务的记录为什么没取到。取到了就缺席。 */
  readonly note?: string;
}

/**
 * 包里一条任务的样子。
 *
 * 与存储层那份（{@link AutomationRawTask}）只差一个名字：那边叫 `key`（`DocStore`
 * 的术语），这里叫 `path`——读这份包的人多半不认识"文档键"是什么，但看得懂位置。
 *
 * **它是相对数据根的位置**，不是绝对路径：数据根本身在 `environment.home` 里，
 * 两者一拼就是绝对路径，而相对那一半换台机器仍然对得上。
 */
export interface ExportedTask {
  readonly taskId: string;
  readonly path: string;
  readonly raw?: string;
  readonly parseError?: string;
  readonly savedAtEpochMs?: number;
}

function exportedTaskOf(row: AutomationRawTask): ExportedTask {
  const { key, ...rest } = row;
  return { ...rest, path: key };
}

/** `2026-08-26T12:34:56.789Z` → `20260826T123456`。UTC，因此换台机器不会换个形状。 */
function stampOf(epochMs: number): string {
  return new Date(epochMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, '');
}

/**
 * 把这份包写下去，**绝不覆盖任何已有的文件**，回它最终落在哪。
 *
 * ## 为什么是 `wx` 而不是"先查存在再写"
 *
 * `wx` 让"不覆盖"成为**结构性**保证：文件已存在时内核直接拒绝，不存在竞态。先
 * `existsSync` 再 `writeFile` 是一次赌博——两次导出同时在跑（同一个 sidecar 里两条
 * RPC）会各自挑中同一个空名字，后写的把先写的截断掉。
 *
 * 而这条规矩要紧的理由不是"少一个文件"：用户发出来的那一份与他机器上此刻那一份
 * 成了不同的东西，**两边却叫同一个名字**。排障时没有比这更坏的。
 *
 * ## 名字怎么排
 *
 * 时刻戳精确到秒，连点两下就落在同一秒里，于是撞了就往后加序号。**没有上限**——
 * 曾经设过 99 次的上限并退回 `-${at % 1000}`，而那个兜底是**构造上必然撞车**的：
 * 走到那一步的前提是 `-2` 到 `-99` 全被占着，而 `at % 1000` 有近一成的概率正落在
 * 这个区间里，于是它保证挑中一个已存在的名字。循环不需要上限：目录里的文件数是有限的。
 */
async function writeFresh(dir: string, at: number, text: string): Promise<string> {
  const base = path.join(dir, `automation-${stampOf(at)}`);
  for (let nth = 1; ; nth += 1) {
    const target = nth === 1 ? `${base}.json` : `${base}-${String(nth)}.json`;
    try {
      await writeFile(target, text, { encoding: 'utf8', flag: 'wx' });
      return target;
    } catch (error: unknown) {
      // 只有"这个名字已经被占"才换下一个；别的失败（没权限、盘满）照旧抛出去。
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }
  }
}

/**
 * 取一样**佐证**，出岔子就换成一句说明。
 *
 * 不把错误对象原样塞进去：它序列化之后常常是一个空对象（`Error` 的字段不可枚举），
 * 而一个空对象比一句"没取到"更难看懂。
 */
async function tolerate<T>(what: string, take: () => Promise<T>): Promise<T | { note: string }> {
  try {
    return await take();
  } catch (error: unknown) {
    return { note: `${what}未能取到：${error instanceof Error ? error.message : String(error)}` };
  }
}

/** 每条任务的运行记录。**一条任务读不出来不拖垮其余**——这份包的价值就在于尽量全。 */
async function runsOf(
  store: Pick<AutomationStore, 'listRuns'>,
  tasks: readonly AutomationRawTask[],
): Promise<{ readonly rows: readonly ExportedRuns[]; readonly total: number }> {
  const rows: ExportedRuns[] = [];
  let total = 0;
  for (const task of tasks) {
    const records = await tolerate(`任务「${task.taskId}」的运行记录`, () =>
      store.listRuns(task.taskId),
    );
    /*
     * 收窄用 `'note' in`，不用 `Array.isArray`：后者对 `readonly T[]` 不收窄 else
     * 那一支（TS 的已知形状），于是那一支里仍然是个联合类型。
     */
    if ('note' in records) {
      // **说明落在自己那一格上，不混进记录里**（理由写在 `ExportedRuns` 上）。
      rows.push({ taskId: task.taskId, records: [], note: records.note });
      continue;
    }
    total += records.length;
    rows.push({ taskId: task.taskId, records });
  }
  return { rows, total };
}

/**
 * 组一份包，**并把"数了几条运行记录"一并交出来**。
 *
 * 回执上那个计数必须与包里的内容同源：分两次去数的话，两次之间落下的一条新记录会让
 * 屏幕上的数字与文件里的条数对不上——而排障的人正是拿这两样互相印证的。
 */
async function bundleOf(
  host: ToposHost,
  at: number,
): Promise<{ readonly bundle: AutomationBundle; readonly runCount: number }> {
  const store = automationStoreFor(host);
  const tasks = await store.scanRawTasks();
  const runs = await runsOf(store, tasks);
  const bundle: AutomationBundle = {
    kind: AUTOMATION_BUNDLE_KIND,
    version: AUTOMATION_BUNDLE_VERSION,
    exportedAt: at,
    environment: {
      platform: process.platform,
      nodeVersion: process.version,
      // **宿主自己那个读数**（全仓唯一读系统时区的地方），不在这里另读一次。
      hostTimeZone: hostAutomationTimeZone(),
      nowEpochMs: at,
      home: host.process.home,
      userId: host.userId,
      pid: host.pid,
    },
    doctor: await tolerate('环境自检', () => doctorCheck(host)),
    scheduler: await tolerate('后台服务状态', () =>
      resolveSchedulerStatus(automationSchedulerProbeFor(host)),
    ),
    heartbeat: await tolerate('后台服务心跳', async () =>
      readHealth({ path: daemonHeartbeatPath(host.process.home), nowEpochMs: at }),
    ),
    tasks: tasks.map(exportedTaskOf),
    runs: runs.rows,
  };
  return { bundle, runCount: runs.total };
}

/**
 * 揭示不了时抛的那一条。三段式，且第三段给的是**用户自己够得着**的下一步。
 *
 * 措辞是「导出后会存放在」而不是「已经导出到」：这条方法**独立可调**，而它上面那句
 * 注释自己承认过目录可能还没建过（一次都没导过）。界面上那颗钮只在导出成功之后才摆，
 * 但这一层不该靠调用方的时序去决定自己说的话是不是真的。
 */
function revealUnsupported(platform: string, target: string): HostError {
  return new HostError(
    'REVEAL_UNSUPPORTED',
    `当前系统（${platform}）没有可用的文件管理器调用方式，无法为您打开该位置。` +
      `定时任务的诊断信息导出后会存放在：${target}。` +
      '请手动前往该文件夹取走这份文件。',
  );
}

/**
 * 造一份「导出诊断信息」的实现。
 *
 * `now` 与 `platform` 可注入**只为用例**：时刻决定文件名，而"两次导出是两份文件"
 * 这条规矩得测得动；平台决定揭示用哪条命令，而那三条在同一台机器上只走得通一条。
 */
export function createAutomationDiagnostics(
  host: ToposHost,
  options: {
    readonly now?: (() => number) | undefined;
    readonly platform?: string | undefined;
    readonly run?:
      ((command: { command: string; args: readonly string[] }) => Promise<void>) | undefined;
  } = {},
): AutomationDiagnosticsPort {
  const now = options.now ?? Date.now;
  const dir = path.join(host.process.home, DIAGNOSTICS_DIRNAME);
  return {
    export: async () => {
      const at = now();
      const { bundle, runCount } = await bundleOf(host, at);
      await mkdir(dir, { recursive: true });
      // **两个空格缩进**：这份文件是给人读的，而排障的人多半是在文本编辑器里翻它。
      const target = await writeFresh(dir, at, `${JSON.stringify(bundle, null, 2)}\n`);
      return { path: target, taskCount: bundle.tasks.length, runCount };
    },
    reveal: async () => {
      // 目录可能还没建过（一次都没导过）：先建再开，比报一句"那里什么都没有"有用。
      await mkdir(dir, { recursive: true });
      const platform = options.platform ?? process.platform;
      const command = revealCommandOf(platform, dir, false);
      if (command === undefined) {
        throw revealUnsupported(platform, dir);
      }
      await (options.run ?? revealPath)(command);
      return { path: dir };
    },
  };
}
