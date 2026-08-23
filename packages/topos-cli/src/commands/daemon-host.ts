/**
 * `topos daemon start` 去执行**哪一个文件**，以及怎么执行它。
 *
 * ## 这个文件替掉了什么
 *
 * 从前 `topos daemon start` 跑的是**命令行自己那套运行时**（`daemon-runtime.ts` 的
 * `runDaemon`）：自己的单实例锁、自己的控制通道、自己的实例文件。那套东西**根本不启动
 * 宿主**——拉起来的进程没有控制面、没有自动化存储、没有调度器；而壳读的是
 * `<home>/daemon.json`，那份文件压根不会出现。现象是壳成功 spawn、子进程打印
 * 「已启动」、然后壳轮询 30 秒超时，比"拉不起来"难查得多。
 *
 * **一台机器一个后台服务，就是宿主那个。** 于是这条命令的全部职责变成两件事：
 * 找到 `@topos/host` 的入口脚本，把它起起来。
 *
 * ## 为什么是查找而不是 `import`
 *
 * 本包**不依赖 `@topos/host`**，理由与 `daemon-records.ts` 文件头那一段相同：
 * 那张运行时白名单是逐个点名的，加上去等于宣布"命令行这个部署里装着桌面宿主"，
 * 而本包的存在意义恰恰是"领域无关、可独立发布"。代价就是这条查找顺序——它与壳那边
 * `Launcher::pick` 是同一种东西，因此也照它的教训办：**收成纯函数**，让四种处境
 * 都测得到。那次事故的内容正是"判定本身没错，错的是它永远只走得到最后一档"，
 * 而在开发机上最后一档总是命中（pnpm 把 workspace 的 bin 链进了 PATH）。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 显式指定入口的环境变量。**它压过全部查找顺序**：装法千奇百怪，总要留一条出路。 */
export const HOST_ENTRY_ENV = 'TOPOS_HOST_ENTRY';

/**
 * PATH 上那个裸名字。
 *
 * **是裸名字，不是一条半拼出来的路径**——拼出来的路径只会以「文件不存在」失败，
 * 而裸名字交给系统去找；开发机上 pnpm 把 workspace 的 bin 链进了 PATH，它是真的在。
 */
export const HOST_ON_PATH = 'topos-host';

/** 宿主入口脚本在它自己包里的相对位置。**与 `@topos/host` 的 `bin` 字段同一个字面量。** */
const ENTRY_IN_PACKAGE = path.join('bin', 'topos-host.mjs');

export interface HostEntry {
  /** 要执行的程序。自带入口脚本时是本进程这个 node，退到 PATH 时是裸名字。 */
  readonly program: string;
  /** 程序名之后的前置参数。自带入口脚本时就是那个脚本的路径。 */
  readonly leading: readonly string[];
}

/**
 * 按顺序排出全部候选。**每一条都指向宿主的入口脚本**，一条都不指回本包。
 *
 * 三条候选覆盖三种真实布局，且它们**互不重叠**：
 *
 *  1. 仓库里——`packages/topos-cli` 旁边就是 `packages/topos-host`；
 *  2. 装出来的——`node_modules/@topos/cli` 旁边就是 `node_modules/@topos/host`；
 *  3. 本包自己的 `node_modules` 底下（有人把宿主装成了命令行的依赖）。
 *
 * 顺序是"离得越近越优先"：同一台机器上同时存在仓库与安装两份时，跑的那一份命令行
 * 该配它自己那棵树里的宿主，而不是另一棵树里版本可能不同的那个。
 */
export function hostEntryCandidates(cliPackageRoot: string): readonly string[] {
  const beside = path.dirname(cliPackageRoot);
  return [
    path.join(beside, 'topos-host', ENTRY_IN_PACKAGE),
    path.join(beside, 'host', ENTRY_IN_PACKAGE),
    path.join(cliPackageRoot, 'node_modules', '@topos', 'host', ENTRY_IN_PACKAGE),
  ];
}

/**
 * 挑一条。**显式指定的那条不问它在不在**——用户说了算，起不来的时候会说话，
 * 而在这里静默忽略一次明确的设置，用户看到的是"我明明指了它，它还是去跑别的"。
 */
export function pickHostEntry(
  configured: string | undefined,
  candidates: readonly string[],
  exists: (file: string) => boolean = existsSync,
): HostEntry {
  const explicit =
    configured === undefined || configured.trim() === '' ? undefined : configured.trim();
  const entry = explicit ?? candidates.find((one) => exists(one));
  if (entry === undefined) {
    return { program: HOST_ON_PATH, leading: [] };
  }
  /*
   * **自带的入口脚本要交给本进程这个 node 去跑**，不是直接执行它。
   *
   * 那个 `.mjs` 上的 shebang 只在它有执行位、且平台认 shebang 时才成立——装出来的
   * 包里两条都不保证。用 `process.execPath` 还顺带钉死了一件事：跑后台服务的 Node
   * 与跑这条命令的是同一个，版本对不上这件事就不可能悄悄发生。
   */
  return { program: process.execPath, leading: [entry] };
}

/**
 * 本包自己的包根。查找顺序从这里起算。
 *
 * `src/commands/` 与 `dist/commands/` 都是往上两层——源码跑测试与产物跑生产因此
 * 指向同一处（与 `@topos/core` 那两个内置资产常量同一个路子）。
 */
export function cliPackageRoot(from: string = fileURLToPath(import.meta.url)): string {
  return path.resolve(path.dirname(from), '..', '..');
}

/** 本次要执行的那条命令。 */
export function hostEntryOf(
  env: Readonly<Record<string, string | undefined>>,
  exists: (file: string) => boolean = existsSync,
): HostEntry {
  return pickHostEntry(env[HOST_ENTRY_ENV], hostEntryCandidates(cliPackageRoot()), exists);
}

export interface HostLaunch {
  readonly program: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

/**
 * 拼一条起后台服务的命令。
 *
 * **两件事是它的全部要点：**
 *
 *  1. **没有 `daemon` 也没有 `start`。** 宿主的入口不带任何参数就是"起一个后台服务"；
 *     顺手把旧那两个词留着，等于让这条命令继续指向命令行自己那套运行时——而那正是
 *     这次要拆掉的东西。
 *  2. **把本次解析出的数据根传下去，而且传两遍**：命令行参数（宿主 `resolveStartup`
 *     的第一优先级）与环境变量（第二优先级）。传两遍不是冗余——命令行参数保证本次
 *     一定落在这个数据根上，环境变量则让它 spawn 出去的任何东西也跟着走。
 *     "客户端在 X 读记录、后台服务往 Y 写记录"这件事不该有可能发生。
 */
export function hostLaunchCommand(entry: HostEntry, home: string): HostLaunch {
  return {
    program: entry.program,
    args: [...entry.leading, '--home', home],
    env: { TOPOS_HOME: home },
  };
}
