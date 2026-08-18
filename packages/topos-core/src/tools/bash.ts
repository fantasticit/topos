/**
 * `Bash`：经沙箱接缝包装后启动一条命令（design D5、tasks 5.4 / 5.5 / 5.10）。
 *
 * 四条不可退让的性质：
 *
 *  1. **返回必须带退出码。** 把标准输出、标准错误拼起来返回，模型无法可靠判断
 *     命令是否失败——它会把一条报错的编译当成编译通过。退出码还必须出现在正文的
 *     **第一行**：写在尾部的话，正是超大输出这种最需要它的场合会被截断吃掉。
 *  2. **不加载登录 profile。** `-c` 而不是 `-lc`，并剔除 `BASH_ENV` / `ENV`
 *     （非交互 shell 仅剩的启动脚本入口）。部署方的 profile 会把 agent 的环境
 *     悄悄换成另一副样子，而故障现场毫无线索。
 *  3. **沙箱不可用即失败，绝不降级为不受限执行**（`topos-sandbox` D7）。
 *  4. **执行完整性必须在启动之前核对**（tasks 5.10）：接缝只能报告 `partial`，
 *     真正把它挡下来的是这里。
 *
 * 本文件**没有**任何理解命令意图的代码：安全边界由沙箱强制，命令文本的风险分类
 * 必然被绕过（`topos-sandbox` D1），将来也不该有。
 */
import { classifyExecution } from '../exec/classify.js';
import type { ConfinedArgv, SandboxSeam } from '../exec/sandbox.js';
import { assertConfinedPolicy, isSandboxError } from '../exec/sandbox.js';

import { assertEnforcementRequirement, checkEnforcement, messageOf } from './guard.js';
import type { ProcessRunResult, ProcessRunner } from './ports.js';
import {
  ToolConfigError,
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolErrorCode,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';

/**
 * 非登录、非交互：这条 argv 的形态本身就是「不读 profile」的一半。
 *
 * **`--norc` 不是多余的。** 非交互 shell 本不该读 `.bashrc`，除非 bash 认为自己是
 * 被 rshd / sshd 启动的；它的判据是 `isnetconn(0)`——标准输入是不是 socket。
 * 而 Node 在 macOS 上给子进程的 stdio 管道**正是 socketpair**，于是这条判据恒真：
 * agent 起的每一条命令都会去执行部署方的 `.bashrc`。实测形态是一次普通的
 * `echo hi` 在 stderr 里带回 `/Users/…/.bashrc: line 8: /.cargo/env: No such file`
 * ——开发者自己的 rc 文件在 agent 的进程里跑，而环境表是空的。
 * 剔除 `BASH_ENV` / `ENV` 挡不住它，只有这个标志能。
 */
const DEFAULT_SHELL = ['/bin/bash', '--norc', '-c'] as const;

/** 登录 shell 的写法。`-lc` 这类组合标志同样要认出来。 */
const LOGIN_FLAGS = /^-(?:-login|[a-z]*l[a-z]*)$/;

/** 非交互 shell 仅剩的两个启动脚本入口，一并剔除。 */
const PROFILE_ENV_VARS = ['BASH_ENV', 'ENV'] as const;

const DEFAULT_TIMEOUT_MS = 120_000;

/** 单路输出的字节上限：没有它，一条 `yes` 就能在超时到来之前吃光内存。 */
const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * 两种方言的门面：**名字、描述、入参说明**。
 *
 * 机制完全共用（沙箱包装、完整性核对、退出码抬头、输出上限），差的只有模型
 * 看得见的那一层。名字必须跟着实际跑的东西走——叫 `Bash` 而底下跑 PowerShell
 * 是一个会让模型一直写错语法、且从工具表上看不出来的谎言
 * （`topos-windows-runnable` D-W1）。
 */
interface Dialect {
  readonly name: 'Bash' | 'PowerShell';
  readonly description: string;
  readonly commandHint: string;
  /** 缺省 argv 前缀。PowerShell 没有——落点是部署事实，本包不猜。 */
  readonly defaultShell: readonly string[] | undefined;
}

const BASH: Dialect = {
  name: 'Bash',
  description: '在受限沙箱内执行一条 shell 命令，返回退出码与两路输出。',
  commandHint: '要执行的 shell 命令。',
  defaultShell: DEFAULT_SHELL,
};

/**
 * PowerShell 那份描述里的三句话都是**模型会猜错的事**，不是客套：
 *
 *  - 路径形态：它默认会写 `/c/Users/...` 或 `~`，那在原生 Win32 路径上不成立；
 *  - 环境变量：`$VAR` 在 PowerShell 里是它自己的变量，读进程环境要 `$env:VAR`；
 *  - **每次调用是全新进程**：模型默认假设 `cd` 能跨调用保留，而这里不能——
 *    不写明的话它会先 `cd` 再在下一次调用里用相对路径，然后困惑于文件找不到。
 */
const POWERSHELL: Dialect = {
  name: 'PowerShell',
  description:
    '在受限沙箱内执行一条 PowerShell 命令，返回退出码与两路输出。' +
    '路径用原生 Windows 形态（C:\\...），读环境变量用 $env:NAME。' +
    '每次调用都是全新进程：cwd、变量、函数都不跨调用保留，要换目录就传 path 参数而不是 cd。',
  commandHint: '要执行的 PowerShell 命令。每次调用是全新进程，状态不保留。',
  defaultShell: undefined,
};

function schemaOf(dialect: Dialect): ToolInputSchema {
  return {
    properties: {
      command: { description: dialect.commandHint, type: 'string' },
      timeoutMs: { description: '本次执行的墙钟上限，只能比工具配置更短。', type: 'integer' },
    },
    required: ['command'],
    type: 'object',
  };
}

export interface BashToolOptions {
  readonly sandbox: SandboxSeam;
  readonly runner: ProcessRunner;
  /**
   * 本调用方要求的执行完整性。**必填、无缺省**——理由见 `guard.ts`
   * 的 `assertEnforcementRequirement`。
   */
  readonly requiredEnforcement: unknown;
  /** shell 的 argv 前缀，缺省 `['/bin/bash', '-c']`。含登录标志时构造期即拒绝。 */
  readonly shell?: readonly string[] | undefined;
  /** 子进程的完整环境变量表，缺省空表。**不隐式继承宿主进程。** */
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxOutputBytes?: number | undefined;
}

function assertNoLoginShell(shell: readonly string[]): readonly string[] {
  if (shell.length === 0 || shell[0] === undefined || shell[0] === '') {
    throw new ToolConfigError('shell 至少要有一个非空的程序名。');
  }
  const login = shell.slice(1).filter((token) => LOGIN_FLAGS.test(token));
  if (login.length > 0) {
    throw new ToolConfigError(
      `shell 不得包含登录标志（${login.join(', ')}）：login shell 会加载部署方的 profile，` +
        '把 agent 的环境悄悄换成另一副样子，而故障现场毫无线索。',
    );
  }
  return shell;
}

/** 环境变量表由工具显式构造：合并宿主环境等于把凭证默认交给受限进程。 */
function childEnv(base: Readonly<Record<string, string>>): Record<string, string> {
  const env = { ...base };
  for (const name of PROFILE_ENV_VARS) {
    delete env[name];
  }
  return env;
}

function sandboxErrorResult(error: unknown): ToolResult {
  const code: ToolErrorCode = isSandboxError(error, 'SANDBOX_MODE_NOT_CONFINABLE')
    ? 'sandbox-mode-not-confinable'
    : 'sandbox-unavailable';
  return toolFailure(code, messageOf(error));
}

/** 退出码在**第一行**，且信号、超时、输出上限三种「不是普通退出」的情形都写明。 */
function headerOf(observed: ProcessRunResult): string {
  const parts = [`退出码 ${observed.exitCode ?? 'null'}`];
  if (observed.signal !== undefined && observed.signal !== null) {
    parts.push(`被信号 ${observed.signal} 终止`);
  }
  if (observed.timedOut) {
    parts.push('执行超时，进程已被收走');
  }
  if (observed.outputTruncated) {
    parts.push('输出撞上字节上限，进程已被提前收走，以下只是前缀');
  }
  return parts.join('；');
}

function verdictCode(
  observed: ProcessRunResult,
  confined: ConfinedArgv,
): ToolErrorCode | undefined {
  if (observed.spawnError !== undefined) {
    return 'launch-failed';
  }
  // 运行器失败优先于一切：命令根本没执行，与「命令失败了」正交（`exec/classify.ts`）。
  if (classifyExecution(observed, confined).verdict === 'runner-failure') {
    return 'sandbox-runner-failure';
  }
  if (observed.timedOut) {
    return 'timeout';
  }
  return observed.exitCode === 0 ? undefined : 'command-failed';
}

function bodyOf(observed: ProcessRunResult, confined: ConfinedArgv): string {
  const sections = [headerOf(observed)];
  if (observed.spawnError !== undefined) {
    sections.push(`进程未能启动：${observed.spawnError}`);
  }
  if (classifyExecution(observed, confined).verdict === 'denied') {
    sections.push(`沙箱拦下了这条命令的某个动作（后端 ${confined.backend}）。`);
  }
  if (observed.stdout !== '') {
    sections.push(`--- 标准输出 ---\n${observed.stdout}`);
  }
  if (observed.stderr !== '') {
    sections.push(`--- 标准错误 ---\n${observed.stderr}`);
  }
  return sections.join('\n');
}

function createCommandTool(dialect: Dialect, options: BashToolOptions): Tool {
  const required = assertEnforcementRequirement(options.requiredEnforcement);
  const configured = options.shell ?? dialect.defaultShell;
  if (configured === undefined) {
    // 装配点没给壳。**不猜**：`powershell.exe` 的落点是部署事实，本包去 `PATH`
    // 里找它等于把「模型的命令由谁解释」交给任何能改 `PATH` 的人。
    throw new ToolConfigError(
      `${dialect.name} 工具必须由装配点给出 shell——本包不猜可执行文件的位置。`,
    );
  }
  const shell = assertNoLoginShell(configured);
  const env = childEnv(options.env ?? {});
  const ceiling = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  return {
    description: dialect.description,
    inputSchema: schemaOf(dialect),
    name: dialect.name,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const command = stringField(input, 'command');
      if (command === undefined || command === '') {
        return toolFailure('invalid-input', 'command 必须是非空字符串。');
      }
      const asked = fieldOf(input, 'timeoutMs');
      // 只能收紧不能放宽：本次调用的上限是模型给的，而模型不该能超过部署方的配置。
      const timeoutMs =
        typeof asked === 'number' && Number.isInteger(asked) && asked > 0
          ? Math.min(asked, ceiling)
          : ceiling;

      let confined: ConfinedArgv;
      try {
        // `danger-full-access` 在这里被挡下：绕过必须是调用方的显式分支，
        // 不是本工具的一种模式（`topos-sandbox` D2）。
        const policy = assertConfinedPolicy(context.policy);
        confined = options.sandbox.confine([...shell, command], policy);
      } catch (error) {
        return sandboxErrorResult(error);
      }

      // **核对必须发生在启动之前**（tasks 5.10）：核对发生在启动之后就什么都没挡住。
      const insufficient = checkEnforcement(confined, required);
      if (insufficient !== undefined) {
        return insufficient;
      }

      // 有上报通道才要回调：宿主不看进度时，端口那边连一次多余的解码都不做。
      const observed = await options.runner.run({
        argv: confined.argv,
        cwd: context.policy.workspaceRoot,
        env,
        maxOutputBytes,
        timeoutMs,
        ...(context.progress === undefined ? {} : { onOutput: context.progress }),
      });
      const code = verdictCode(observed, confined);
      // 输出原样返回：截断是 `tools.post-execute` 上那条策略的事，工具不参与
      // （`context/spill-policy.ts`）。工具自己截一道，卸载策略就卸不干净。
      return {
        ...(code === undefined ? {} : { code }),
        exitCode: observed.exitCode,
        ok: code === undefined,
        output: bodyOf(observed, confined),
      };
    },
  };
}

/** POSIX 那一支。缺省 `['/bin/bash','--norc','-c']`。 */
export function createBashTool(options: BashToolOptions): Tool {
  return createCommandTool(BASH, options);
}

/**
 * Windows 那一支。**没有缺省壳**：可执行文件的落点是部署事实，装配点必须给。
 *
 * 与 `createBashTool` 是同一份实现的两个门面，不是两条独立代码路径——沙箱包装、
 * 完整性核对、退出码抬头、输出上限一个都不许分叉。
 */
export function createPowerShellTool(options: BashToolOptions): Tool {
  return createCommandTool(POWERSHELL, options);
}
