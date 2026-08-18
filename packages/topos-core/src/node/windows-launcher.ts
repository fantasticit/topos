/**
 * Windows 受限令牌启动器的**解析**（`topos-windows-runnable` D-W6）。
 *
 * 启动器是 `@deepseek-ai/dsh-sandbox-windows-acl` 的 runner（MIT）：一个用 koffi
 * 直接发 `CreateRestrictedToken` / `CreateProcessAsUser` 的 **Node 脚本**。因此
 * 「启动器」是一条 argv 而不是单条路径——`[<node>, <runner.js>]`，「用哪一份 Node
 * 跑它」同样是部署事实（桌面端捆的那份与 `PATH` 里的那份可以不是一个）。
 *
 * ## 两条来源，优先级明确
 *
 *  1. `TOPOS_WINDOWS_CONFINE_EXE`：部署方**显式**给出的 runner 路径。
 *  2. 从本包所在的 `node_modules` 里解析那个包的 `./runner` 子入口。
 *
 * 第 2 条**不是**「去 PATH 里搜」，但它也**不是天然安全的**：Node 的模块解析会沿
 * 目录链一路上溯到文件系统根。一份独立评审实测过——安装在
 * `…/app/node_modules/@topos/core/` 的包，解析结果可以落在上溯五层的
 * `…/node_modules/` 里。而 Windows 上 `C:\` 根的默认 DACL 给 `BUILTIN\Users`
 * 建目录权，也就是说**同一用户下的任意进程都能种一个包，把沙箱启动器换成自己的脚本**。
 *
 * 那不是提权，是更难发现的东西：topos 会一边照常上报 `enforcement: 'partial'`，
 * 一边把每条命令交给攻击者的脚本执行，没有任何一处会红。**fail-open 至少不撒谎。**
 *
 * 所以解析之后必须做**包含性校验**：结果要落在本包所在的那个 `node_modules` 之内，
 * 出界即当作没解析到（走 fail-closed）。
 *
 * 解析不到不是错误：那台机器上就是没有这个可选依赖，后端如实报告不可用，
 * `confine` 抛 `SANDBOX_UNAVAILABLE`（D7 的 fail-closed）。不存在「悄悄放行」。
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 名字本身住在协议层（`protocol/paths.ts`）：它是要告诉用户的东西，界面也引得到。
import { WINDOWS_CONFINE_ENV } from '../protocol/paths.js';

export { WINDOWS_CONFINE_ENV };

/** 受限令牌 runner 所在的包与子入口。**只用于模块解析，不用于路径搜索。** */
const RUNNER_SPECIFIER = '@deepseek-ai/dsh-sandbox-windows-acl/runner';

/** 读取部署方配置的 runner 路径；未配置或只有空白一律视为未配置。 */
export function resolveWindowsConfineLauncher(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const configured = env[WINDOWS_CONFINE_ENV]?.trim() ?? '';
  return configured === '' ? undefined : configured;
}

/**
 * 本包所在的那个 `node_modules`——信任边界。
 *
 * 取**最近的祖先**而不是最外层：npm 的扁平布局与 pnpm 的虚拟仓库都把本包的依赖
 * 放在同一个 `node_modules` 下，因此这一层既够用又最紧。开发态（工作区包不在
 * `node_modules` 里）取不到，返回 `undefined`，解析随之失败——那是对的：
 * 开发态本来就该用显式环境变量。
 */
function installRootOf(from: string): string | undefined {
  let current = path.dirname(from);
  for (;;) {
    if (path.basename(current) === 'node_modules') {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/** `target` 是否落在 `root` 这棵树里。按路径分段比较，不做前缀字符串匹配。 */
function within(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * 从本包的安装树里解析 runner 的绝对路径。
 *
 * 解析失败（没装这个可选依赖）返回 `undefined`——那是**正常形态**，不是异常：
 * 非 Windows 的部署根本不需要它。
 *
 * 解析**成功但落在安装树之外**同样返回 `undefined`：那说明 Node 沿目录链上溯
 * 找到了一个不受本包安装位置保护的目录，见文件头。
 */
export function locateWindowsConfineRunner(from: string = import.meta.url): string | undefined {
  const self = from.startsWith('file:') ? fileURLToPath(from) : from;
  const root = installRootOf(self);
  if (root === undefined) {
    return undefined;
  }
  let resolved: string;
  try {
    resolved = createRequire(self).resolve(RUNNER_SPECIFIER);
  } catch {
    return undefined;
  }
  return within(root, resolved) ? resolved : undefined;
}

export interface WindowsLauncherInput {
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** 用哪一份 Node 跑 runner，缺省当前进程这一份。 */
  readonly nodePath?: string | undefined;
  /** 解析 runner 路径。做成参数是为了让单测不依赖本机装没装那个可选依赖。 */
  readonly locate?: (() => string | undefined) | undefined;
}

/**
 * 给出交给后端的启动器 argv 前缀，或 `undefined`（本机没有可用的 runner）。
 *
 * 显式配置优先：部署方指名的那一份永远压过安装树里找到的。
 */
export function resolveWindowsConfineArgv(
  input: WindowsLauncherInput = {},
): readonly string[] | undefined {
  const runner =
    resolveWindowsConfineLauncher(input.env ?? process.env) ??
    (input.locate ?? locateWindowsConfineRunner)();
  if (runner === undefined) {
    return undefined;
  }
  return [input.nodePath ?? process.execPath, runner];
}
