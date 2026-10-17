/**
 * agent 的 shell 解析（`topos-windows-runnable` D-W1）。
 *
 * ## 为什么这件事必须发生在宿主，而不是工具内部
 *
 * `createBashTool` 的缺省是 `['/bin/bash','--norc','-c']`——那是一条**部署事实**，
 * 不是库的知识。Windows 上那个文件不存在，而库既不该猜安装目录，也不该无条件去
 * `PATH` 里搜：能改 `PATH` 的人就能掉包「模型的每一条命令由谁来解释」。
 * 所以这里只提供纯函数，`env` 表由调用方喂进来。
 *
 * ## Windows 上讲 PowerShell，而且不捆绑任何东西
 *
 * 解析顺序：`TOPOS_SHELL` → `C:\Program Files\PowerShell\7\pwsh.exe` → 宿主 `PATH`
 * 里的 `pwsh.exe` → `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`。
 *
 * **最后一条随系统出厂**，落点固定。这就是「开箱即用」的全部依据：这台 Windows
 * 上必然有一个能跑的壳，不需要用户装 Git for Windows / WSL / MSYS2，也不需要我们
 * 往安装包里塞一份 busybox（那要背 GPLv2 的分发义务，换来的还是个残缺的 ash）。
 *
 * 代价是模型在 Windows 上产出的是 PowerShell 而不是 bash——所以**工具要跟着换名字**。
 * 「名字说 Bash、实际跑 PowerShell」才是谎言；拆掉名字那一半就不是了。
 *
 * ## 方言跟着解析结果走，不跟着平台走
 *
 * 有人把 `TOPOS_SHELL` 指到 `bash.exe`，这台 Windows 上的工具就该叫 `Bash` 并用
 * `-c`；反过来在 macOS 上指到 `pwsh` 也一样。按平台判方言会在这两种情形下重新
 * 制造那个谎言。判据取可执行文件名——它是个**命名**启发式，不是安全判定。
 *
 * ## 解析不成功不抛
 *
 * 返回 `found: false` 而不是抛错：这台机器上读文件、查找与各插件工具都还能用，
 * 因为没有壳就把整个 agent 的装配拉黑是过度反应。失败该落在真正要用命令工具的
 * 那一次——由调用方决定是不装这个工具（D-W5），还是让它在调用时报 `launch-failed`。
 */
import fs from 'node:fs';
import path from 'node:path';

import { AGENT_SHELL_ENV } from '../protocol/paths.js';
import type { ShellDialect } from '../tools/types.js';

export { AGENT_SHELL_ENV };
export type { ShellDialect };

/**
 * 非登录、非交互。`--norc` 与 `createBashTool` 的缺省同一个理由：Node 的 stdio
 * 管道在 macOS 上是 socketpair，bash 的 `isnetconn(0)` 因此恒真，会把自己当成
 * 被 rshd / sshd 启动的而去读 `.bashrc`（见 `tools/bash.ts` 的 `DEFAULT_SHELL`）。
 */
const UNIX_SHELL = ['/bin/bash', '--norc', '-c'] as const;

/**
 * PowerShell 的调用尾巴。
 *
 * `-NoProfile` 是 `--norc` 的对应物，**一个都不能少**：部署方的 profile 会把 agent
 * 的环境悄悄换成另一副样子，而故障现场毫无线索。`-NonInteractive` 让它在需要
 * 输入时失败而不是挂起——一个等着人打字的子进程只会撞上超时。
 */
const POWERSHELL_ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command'] as const;

/** 显式配置的壳只加它自己那条最小标志：用户指了什么，我们就照什么调。 */
const BASH_ARGS = ['-c'] as const;

const DEFAULT_PROGRAM_FILES = 'C:\\Program Files';
const DEFAULT_SYSTEM_ROOT = 'C:\\Windows';

export interface AgentShell {
  /** 交给命令工具 / 作业管理器的 argv 前缀。 */
  readonly argv: readonly string[];
  /** 这条 argv 讲哪种语言。工具名与工具描述跟着它走，不跟着平台走。 */
  readonly dialect: ShellDialect;
  /**
   * 是否真的解析到了一个本机存在的壳。
   *
   * 为假时 `argv` 只是个形状正确的哨兵：直接拿去 spawn 会得到 `launch-failed`。
   * 调用方**应当**据此决定不提供命令工具（D-W5），而不是让模型撞上一次杀轮的失败。
   */
  readonly found: boolean;
}

export interface AgentShellInput {
  readonly platform: string;
  /** 已有的 `shell` 配置。给了就原样用——它是比环境变量更靠前的显式分支。 */
  readonly explicit?: readonly string[] | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /**
   * 该绝对路径是否存在且可执行。缺省查真实文件系统。
   *
   * 做成参数是因为「本机有没有这个文件」在单测里造不出来——而这条函数的分支
   * 全部按**目标平台**分，开发机是 macOS，不注入的话 Windows 那几条永远走不到。
   */
  readonly isExecutable?: ((file: string) => boolean) | undefined;
}

/**
 * Windows 上 `X_OK` 近似于「存在且可访问」。
 *
 * 用 `lstat` 而不是 `access` 的理由在 Store 安装上：那些执行别名是重解析点，
 * 跟随之后会撞上目标的 ACL（`EACCES`），而 `CreateProcess` 其实起得来。
 */
function executableOnDisk(file: string): boolean {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() || stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * 相对路径一律视为未配置：一个要靠 cwd 才说得清的信任根，等于没有信任根。
 * 判定按**目标平台**的语义走——在 macOS 上跑的单测里 `C:\...` 也必须算绝对路径，
 * 否则这条分支在开发机上永远走不到。
 */
function absoluteConfigured(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  platform: string,
): string | undefined {
  const configured = env[name]?.trim() ?? '';
  if (configured === '') {
    return undefined;
  }
  const semantics = platform === 'win32' ? path.win32 : path.posix;
  return semantics.isAbsolute(configured) ? configured : undefined;
}

/** 命名启发式，不是安全判定：认不出来就按 bash 处理（那是历史缺省）。 */
function dialectOf(executable: string): ShellDialect {
  const name = path.win32.basename(path.posix.basename(executable)).toLowerCase();
  return name.startsWith('pwsh') || name.startsWith('powershell') ? 'powershell' : 'bash';
}

function argsFor(dialect: ShellDialect): readonly string[] {
  return dialect === 'powershell' ? POWERSHELL_ARGS : BASH_ARGS;
}

function systemRootOf(env: Readonly<Record<string, string | undefined>>): string {
  return env['SystemRoot']?.trim() ?? env['WINDIR']?.trim() ?? DEFAULT_SYSTEM_ROOT;
}

/** 系统自带的那份 Windows PowerShell 5.1。**落点固定，随系统出厂。** */
function systemPowerShell(env: Readonly<Record<string, string | undefined>>): string {
  return path.win32.join(
    systemRootOf(env),
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
}

/**
 * Windows 上的候选，新的在前。
 *
 * `PATH` 条目可能带引号（`setx` 那种写法会把引号一起存进去），去掉之后再拼。
 * 这条**不是**「去 PATH 里搜任意 shell」：它只认 `pwsh.exe` 这一个名字，且末位
 * 永远是系统自带的那份，因此 PATH 被人动过最坏也只是换一个 PowerShell。
 */
function windowsCandidates(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  const programFiles = env['ProgramFiles']?.trim() ?? DEFAULT_PROGRAM_FILES;
  const fromPath = (env['PATH'] ?? '')
    .split(';')
    .map((entry) => entry.trim().replace(/^"|"$/g, ''))
    .filter((entry) => entry !== '')
    .map((entry) => path.win32.join(entry, 'pwsh.exe'));
  return [
    path.win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
    ...fromPath,
    systemPowerShell(env),
  ];
}

function resolvedOf(executable: string, isExecutable: (file: string) => boolean): AgentShell {
  const dialect = dialectOf(executable);
  return {
    argv: [executable, ...argsFor(dialect)],
    dialect,
    found: isExecutable(executable),
  };
}

export function resolveAgentShell(input: AgentShellInput): AgentShell {
  const { platform } = input;
  const isExecutable = input.isExecutable ?? executableOnDisk;
  const env = input.env ?? {};

  if (input.explicit !== undefined && input.explicit.length > 0) {
    // 登录标志的拒绝仍在命令工具的构造期：那是安全判定，不能有第二份实现。
    return {
      argv: input.explicit,
      dialect: dialectOf(input.explicit[0] ?? ''),
      found: true,
    };
  }

  const configured = absoluteConfigured(env, AGENT_SHELL_ENV, platform);
  if (configured !== undefined) {
    return resolvedOf(configured, isExecutable);
  }

  if (platform !== 'win32') {
    return { argv: [...UNIX_SHELL], dialect: 'bash', found: isExecutable(UNIX_SHELL[0]) };
  }

  for (const candidate of windowsCandidates(env)) {
    if (isExecutable(candidate)) {
      return resolvedOf(candidate, isExecutable);
    }
  }
  // 一个都不在。哨兵取**本该存在的那一个**：错误信息里出现
  // `System32\...\powershell.exe` 比出现 `/bin/bash` 有用得多。
  return { argv: [systemPowerShell(env), ...POWERSHELL_ARGS], dialect: 'powershell', found: false };
}
