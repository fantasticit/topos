/**
 * 诊断包的**落盘与揭示**。组包本身在 `./bundle.ts`，这里只管它写到哪、叫什么名字，
 * 以及怎么把那个位置打开给用户看。
 *
 * ## 三条形状上的决定
 *
 * ### 一、落点由宿主定，界面一个路径都不碰
 *
 * 与 `workspace.upload`、`library.reveal` 同一条裁决：界面说得出"我要导一份"，
 * 说不出它该落在盘上的哪里，那也不该由它说——让渲染层传路径进来，等于把「往任意
 * 位置写文件」这个能力交给它。
 *
 * 落在**数据根**而不是工作区：工作区目录是 agent 读得到的地方，而这份包里现在装着
 * 用户挑中的那些对话的**完整正文**——它比上一版更不该躺在那儿。
 *
 * ### 二、一次导出一份新文件，不覆盖
 *
 * 文件名带**导出那一刻**的时刻戳。覆盖的坏处不是丢文件，是**用户发给你的那一份与
 * 他机器上此刻那一份不是同一个东西**，而两边都叫同一个名字——排障时没有比这更坏的。
 *
 * ### 三、回执报字节数
 *
 * 这份包现在装的是完整对话正文，一条跑了几百次的任务能让它涨到几百 MB。用户要把它
 * 发出去，而"发之前先知道它有多大"是他唯一能自己做的判断。**不设上限**：上限会让
 * "少了一段"变成静默的，而这份包存在的理由正好相反。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { HostError } from '../errors.js';
import type { ToposHost } from '../host.js';
import { revealCommandOf, revealPath } from '../reveal.js';

import { bundleOf, type DiagnosticsSelection } from './bundle.js';

/** 诊断包在数据根下的落点目录。**与工作区无关**，理由见文件头第一条。 */
export const DIAGNOSTICS_DIRNAME = 'diagnostics';

export interface DiagnosticsExportReceipt {
  /** 这份包落在哪。**界面原样显示它**，不自己拼路径。 */
  readonly path: string;
  readonly taskCount: number;
  readonly runCount: number;
  readonly sessionCount: number;
  /** 这份包有多大（字节）。理由见文件头第三条。 */
  readonly bytes: number;
}

/** 导出与揭示这两件事。**由宿主装配**（`diagnostics-rpc.ts`），控制面自己不认识文件系统。 */
export interface DiagnosticsPort {
  export(selection?: DiagnosticsSelection): Promise<DiagnosticsExportReceipt>;
  reveal(): Promise<{ readonly path: string }>;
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
  const base = path.join(dir, `diagnostics-${stampOf(at)}`);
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
 * 揭示不了时抛的那一条。三段式，且第三段给的是**用户自己够得着**的下一步。
 *
 * 措辞是「导出后会存放在」而不是「已经导出到」：这条方法**独立可调**，而目录可能
 * 还没建过（一次都没导过）。界面上那颗钮只在导出成功之后才摆，但这一层不该靠调用方
 * 的时序去决定自己说的话是不是真的。
 */
function revealUnsupported(platform: string, target: string): HostError {
  return new HostError(
    'REVEAL_UNSUPPORTED',
    `当前系统（${platform}）没有可用的文件管理器调用方式，无法为您打开该位置。` +
      `任务诊断信息导出后会存放在：${target}。` +
      '请手动前往该文件夹取走这份文件。',
  );
}

/**
 * 造一份「导出诊断信息」的实现。
 *
 * `now` 与 `platform` 可注入**只为用例**：时刻决定文件名，而"两次导出是两份文件"
 * 这条规矩得测得动；平台决定揭示用哪条命令，而那三条在同一台机器上只走得通一条。
 */
export function createDiagnostics(
  host: ToposHost,
  options: {
    readonly now?: (() => number) | undefined;
    readonly platform?: string | undefined;
    readonly run?:
      ((command: { command: string; args: readonly string[] }) => Promise<void>) | undefined;
  } = {},
): DiagnosticsPort {
  const now = options.now ?? Date.now;
  const dir = path.join(host.process.home, DIAGNOSTICS_DIRNAME);
  return {
    export: async (selection?: DiagnosticsSelection) => {
      const at = now();
      const { bundle, runCount, sessionCount } = await bundleOf(host, at, selection);
      await mkdir(dir, { recursive: true });
      // **两个空格缩进**：这份文件是给人读的，而排障的人多半是在文本编辑器里翻它。
      const text = `${JSON.stringify(bundle, null, 2)}\n`;
      const target = await writeFresh(dir, at, text);
      return {
        path: target,
        taskCount: bundle.tasks.length,
        runCount,
        sessionCount,
        /*
         * **量的是要写出去的那串字节，不是回头再 `stat` 一次。**
         *
         * `stat` 会把"写完之后有别的东西动过这个文件"报成这次导出的大小，而回执上
         * 那个数正是用户拿来判断"我发出去的是不是同一份"的。
         */
        bytes: Buffer.byteLength(text, 'utf8'),
      };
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
