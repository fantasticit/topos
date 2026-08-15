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

/** 非登录、非交互：这条 argv 的形态本身就是「不读 profile」的一半。 */
const DEFAULT_SHELL = ['/bin/bash', '-c'] as const;

/** 登录 shell 的写法。`-lc` 这类组合标志同样要认出来。 */
const LOGIN_FLAGS = /^-(?:-login|[a-z]*l[a-z]*)$/;

/** 非交互 shell 仅剩的两个启动脚本入口，一并剔除。 */
const PROFILE_ENV_VARS = ['BASH_ENV', 'ENV'] as const;

const DEFAULT_TIMEOUT_MS = 120_000;

/** 单路输出的字节上限：没有它，一条 `yes` 就能在超时到来之前吃光内存。 */
const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

const SCHEMA: ToolInputSchema = {
  properties: {
    command: { description: '要执行的 shell 命令。', type: 'string' },
    timeoutMs: { description: '本次执行的墙钟上限，只能比工具配置更短。', type: 'integer' },
  },
  required: ['command'],
  type: 'object',
};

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

export function createBashTool(options: BashToolOptions): Tool {
  const required = assertEnforcementRequirement(options.requiredEnforcement);
  const shell = assertNoLoginShell(options.shell ?? DEFAULT_SHELL);
  const env = childEnv(options.env ?? {});
  const ceiling = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  return {
    description: '在受限沙箱内执行一条 shell 命令，返回退出码与两路输出。',
    inputSchema: SCHEMA,
    name: 'Bash',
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
