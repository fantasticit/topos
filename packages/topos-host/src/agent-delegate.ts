import { randomUUID } from 'node:crypto';

import type { ProcessRunner } from '@topos/core';
import type { MemberExecutionRuntime } from '@topos/core/protocol';
import type { AgentProfile, MemberDelegate } from '@topos/plugin-team';
import { probeA2aAgent, type A2aFetcher } from '@topos/plugin-team/node';

import { claudeStreamReader, codexStreamReader, localFailureMessage } from './local-agent-run.js';

export interface MemberDelegateOptions {
  readonly profile: AgentProfile;
  readonly runner: ProcessRunner;
  readonly cwd: string;
  /** 传给本机 Agent 子进程的受限环境。 */
  readonly env: Readonly<Record<string, string>>;
  /** 只用于按名称读取远程 Agent 凭据，不会整体传给子进程。 */
  readonly credentialEnv?: Readonly<Record<string, string>>;
  readonly fetcher: A2aFetcher;
}

export function definedEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/**
 * **任务正文与参数之间的那道墙。**
 *
 * `claude --help` 写的是 `--add-dir <directories...>`——尖括号里那三个点是可变元
 * 参数，它一直吃到下一个以 `-` 开头的 token 为止。模型与思考等级留空（那正是缺省）
 * 时，`--add-dir` 后面紧跟的就是正文，于是正文被当成第二个目录吃掉。本机拿生产 argv
 * 原样跑过：`Error: Input must be provided either through stdin or as a prompt
 * argument when using --print`，退出码 1、没有最终回复。**配了工作目录或额外目录的
 * 成员每一次派活都必然失败**，而屏幕上那句话（「它自己说的是：Error: Input must
 * be…」）与真实原因毫无关系。加上这一格之后同一条命令正常返回。
 *
 * 它同时堵掉另一件事：正文是**团长模型写的**，上游可以是读进来的文档或网页。
 * 不隔离的话，正文里一个 `--permission-mode=bypassPermissions` 这样的单 token 就会
 * 覆盖前面按 `writable` 定死的档位——而这条路上的成员不跑在 Topos 沙箱里、没有审批
 * 入口，那是一次从沙箱内的团长到宿主账号的提升。
 *
 * 两家都认这一格：commander 与 clap 都把 `--` 当作"后面全是位置参数"。
 */
const TASK_SEPARATOR = '--';

/** 本机 Agent 的两家，各自的**显示名**与流式读者。 */
const LOCAL_PROVIDERS = {
  'claude-code': { label: 'Claude Code', reader: claudeStreamReader },
  codex: { label: 'Codex', reader: codexStreamReader },
} as const;

/**
 * Agent 配置 → 可以写进会话事件的最小运行身份。
 * 命令路径、远程地址与凭据都属于敏感部署细节，不进入协议。
 */
export function memberExecutionOf(profile: AgentProfile): MemberExecutionRuntime {
  if (profile.runtime.kind === 'topos') {
    return { kind: 'topos' };
  }
  if (profile.runtime.kind === 'local-cli') {
    return { kind: 'local-cli', provider: profile.runtime.provider };
  }
  return { kind: 'a2a' };
}

/**
 * 一位成员在名单上那句「谁在跑它」。
 *
 * **`topos` 那一档不写**：内置是缺省形态，每行都挂一个「内置」只会把真正的例外
 * （本机命令行、远程服务）淹掉——与 `memberLine` 里「只读的不标」同一条理由。
 *
 * 它进的是团长的系统提示词（`plugin-team` 的 `MemberRuntimeLabels`）。**只到运行方式
 * 为止，不含命令路径与地址**：那两样是敏感部署细节，与 `memberExecutionOf` 同一条界线。
 */
export function memberRuntimeLabelOf(profile: AgentProfile): string | undefined {
  if (profile.runtime.kind === 'a2a') {
    return '远程 Agent 服务';
  }
  if (profile.runtime.kind !== 'local-cli') {
    return undefined;
  }
  const product = profile.runtime.provider === 'codex' ? '本机 Codex' : '本机 Claude Code';
  /*
   * **工作目录也要说出来。** 团长写工作项细节时要给出必读文件的路径，而那些路径的基准
   * 是成员那一侧的起点，不是工作区根。不告诉它这一条，它写出来的清单成员一个都打不开
   * ——实测那次事故的另一半正是这个（团长按工作区根写路径，成员在别处）。
   *
   * 命令路径仍然不出现：那是敏感部署细节，与 `memberExecutionOf` 同一条界线。
   * 工作目录不同——它是用户自己填的、且团长非知道不可。
   */
  return profile.workdir === undefined ? product : `${product} · ${profile.workdir}`;
}

type LocalRuntime = Extract<AgentProfile['runtime'], { readonly kind: 'local-cli' }>;

/**
 * **一次本机派活的完整命令行。**
 *
 * 抽成纯函数不只是为了行数：argv 是这条路上唯一的边界（本机命令行**不跑在 Topos 沙箱
 * 里**——这条路把原样 argv 交给端口，中间没有 `confine`），而边界值得能被单独喂进去
 * 断言，不必先起一个进程。
 */
function localArgvOf(input: {
  readonly runtime: LocalRuntime;
  readonly profile: AgentProfile;
  readonly cwd: string;
  readonly task: string;
  readonly writable: boolean;
}): readonly string[] {
  const { runtime, profile, cwd, task, writable } = input;
  /*
   * **这一位在哪个目录里干活。**
   *
   * 交给它的 `cwd` 就是它的全部边界——实测被拒的那两次，是命令行自己的权限模型在拦
   * "cwd 之外"，而那台机器上没有可用的审批入口，重试同样会被拒。
   *
   * 因此这一格是启动参数不是弹窗：边界在 argv 里定死，无人值守也照样生效。
   */
  const workdir = profile.workdir ?? cwd;
  /*
   * **这一位够得着哪些目录。**
   *
   * 两条来源合成一份：换了工作目录时**工作区根要单独加回去**（素材、上传件与交付落点
   * 都在那儿，而它此刻已不在 cwd 之下），加上档案上显式列的那几个。
   *
   * 一份清单而不是一个目录，是实测逼出来的：一次任务同时要读一个代码仓与一份放在别处的
   * 输入文件，成员两个都够不着，四个工作项全部卡在第 1 步。**两家都支持 `--add-dir`
   * 且都可重复**：Claude Code 那半在本机 `claude --help` 上逐字核对过；Codex 那半
   * 本机没装，核对的是官方文档与 `openai/codex` 的问题单——**这一半是二手证据**，
   * 装上之后应当再核一次。
   *
   * Codex 那份文档还写着一条**要挡掉的行为**：`--add-dir` 收到一个不存在的路径会
   * **静默忽略**——成员够不着文件，而屏幕上没有一处说得出为什么，正是这次要消灭的那一幕。
   * 挡它的闸在保存那一步（`agent-rpc.ts` 的 `assertWorkdir`：存不进一个不存在的目录）。
   * **剩下的口子如实记着**：档案存下之后那个目录才被删掉的话，这里仍然照传不误。
   *
   * 去重并保持顺序：重复交同一个目录不报错，但会让 argv 变长且难读。
   */
  const reachable = [
    ...new Set([...(workdir === cwd ? [] : [cwd]), ...(profile.extraDirs ?? [])]),
  ].flatMap((dir) => ['--add-dir', dir]);
  /*
   * **档案上的覆盖项 → 这一家命令行的参数**。
   *
   * 两家的写法不同（Claude Code 是两个具名开关，Codex 的思考等级走通用配置覆盖），
   * 而"哪一档存在"由 `effortsFor` 那一份表说了算——界面按它裁下拉、落盘按它拒收，
   * 到这里已经不可能出现一个这家不认识的值。
   *
   * **没写就一个参数都不加**：传一个空值等于替用户做主，而命令行自己那份配置
   * 才是他此前设好的东西。
   */
  const codex = runtime.provider === 'codex';
  const { model, effort } = profile;
  const overrides = codex
    ? [
        ...(model === undefined ? [] : ['-m', model]),
        ...(effort === undefined ? [] : ['-c', `model_reasoning_effort=${effort}`]),
      ]
    : [
        ...(model === undefined ? [] : ['--model', model]),
        ...(effort === undefined ? [] : ['--effort', effort]),
      ];
  /*
   * **这一位在本机能做到什么份上。**
   *
   * 前面几格解决的是文件够不够得着（工作目录、额外可访问目录）。命令类调用是另一件事：
   * 命令行自己的权限模型会拦下它们，而我们传的是"不弹窗"——**一次拦下就是一次拒绝**。
   * 实测的形态是成员起不了容器、跑不了包管理器、开不了端口。
   *
   * `unrestricted` 那一档把这位成员在本机的边界整个交出去：它跑在用户自己的账号下。
   * 因此它**只由用户在 Agent 配置里显式选**（`AgentProfile.access`），缺省一格不动——
   * 下面两支的缺省分支与从前逐字相同。
   */
  const unrestricted = profile.access === 'unrestricted';
  const codexSandbox = (): string => {
    if (unrestricted) {
      return 'danger-full-access';
    }
    return writable ? 'workspace-write' : 'read-only';
  };
  const claudePermission = (): string => {
    if (unrestricted) {
      return 'bypassPermissions';
    }
    return writable ? 'acceptEdits' : 'dontAsk';
  };
  if (codex) {
    return [
      runtime.command,
      'exec',
      '--ephemeral',
      '--json',
      /*
       * 实测报错：`Not inside a trusted directory and --skip-git-repo-check was not
       * specified`。派活的目录不一定是 Git 仓库（资料目录、素材目录都不是），
       * 而"这个目录是不是仓库"与"该不该在这儿干活"无关——那是用户在配置里
       * 已经答过的问题。
       */
      '--skip-git-repo-check',
      '-s',
      codexSandbox(),
      '-C',
      workdir,
      ...reachable,
      ...overrides,
      TASK_SEPARATOR,
      task,
    ];
  }
  return [
    runtime.command,
    '-p',
    /*
     * **`stream-json` 而不是 `json`**：后者要等进程整个结束才有一个字，
     * 而这条路上一次运行可以跑三十分钟。实测那一幕是"用户屏幕上只有一条
     * 绕着卡片跑的光带"——而"看不见它在干活"与"它没干活"在屏幕上不可分辨。
     * `--verbose` 是 CLI 对这个格式的硬要求（`claude --help` 写着）。
     */
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--permission-mode',
    claudePermission(),
    '--permission-prompts',
    'none',
    ...reachable,
    ...overrides,
    TASK_SEPARATOR,
    task,
  ];
}

function localDelegate(options: MemberDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'local-cli') {
    throw new Error('Agent 不是本机运行方式');
  }
  const { label, reader: readerOf } = LOCAL_PROVIDERS[runtime.provider];
  const workdir = options.profile.workdir ?? options.cwd;
  const delegate: MemberDelegate = async ({ task, signal, member, onProgress }) => {
    const argv = localArgvOf({
      runtime,
      profile: options.profile,
      cwd: options.cwd,
      task,
      writable: member.writable === true,
    });
    const reader = readerOf();
    /*
     * 端口**可以**不实现边跑边回调（`onOutput` 在契约上是可选的，而 `ProcessRunner`
     * 是一个接缝：装配点换一个实现完全合法）。那时收场之后把累积的全文一次喂进去，
     * 结论照样取得到——**此时不再报进度**：一次已经结束的运行，进度是噪音不是信息。
     */
    let streamed = false;
    const result = await options.runner.run({
      argv,
      cwd: workdir,
      env: options.env,
      timeoutMs: 30 * 60_000,
      maxOutputBytes: 8 * 1_024 * 1_024,
      signal,
      detached: true,
      /*
       * **边跑边交付**。端口一直有这一口（`ProcessRunRequest.onOutput`），
       * 这条路此前没用过它。不给 `streamOnly`：跑砸那句话要拿全文的尾巴去解释，
       * 而那份全文正是端口累积的那一份。
       */
      onOutput: (chunk) => {
        streamed = true;
        reader.push(chunk, (note) => onProgress?.(note));
      },
    });
    if (!streamed && result.stdout !== '') {
      reader.push(result.stdout, () => {});
    }
    /*
     * **收场时把攒着的半行交出去。** 最后一行不带换行是常态：读者按换行断句，
     * 少了这一步，`result` 那一行永远进不了解析器，一次成功的运行会被判成
     * 「没有交回结论」——连同它的全部输出摆到用户面前。
     */
    reader.end();
    const text = reader.result();
    if (result.exitCode !== 0 || result.outputTruncated || text === undefined) {
      throw new Error(localFailureMessage(label, result));
    }
    return text;
  };
  return Object.assign(delegate, { execution: memberExecutionOf(options.profile) });
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function textPartsOf(value: unknown): string[] {
  const raw = recordOf(value);
  const parts = Array.isArray(raw.parts) ? raw.parts : [];
  return parts.flatMap((part) => {
    const item = recordOf(part);
    return (item.kind === 'text' || item.type === 'text') && typeof item.text === 'string'
      ? [item.text]
      : [];
  });
}

function resultTextOf(value: unknown): string {
  const raw = recordOf(value);
  const direct = textPartsOf(raw);
  const artifacts = Array.isArray(raw.artifacts) ? raw.artifacts.flatMap(textPartsOf) : [];
  const status = recordOf(raw.status);
  const statusMessage = textPartsOf(status.message);
  return [...direct, ...artifacts, ...statusMessage].filter(Boolean).join('\n\n').trim();
}

function terminalStateOf(value: unknown): string | undefined {
  const state = recordOf(recordOf(value).status).state;
  return typeof state === 'string' ? state.toLowerCase().replace(/^task_state_/, '') : undefined;
}

function bearerTokenOf(options: MemberDelegateOptions): string | undefined {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'a2a' || runtime.bearerTokenEnv === undefined) {
    return undefined;
  }
  return (options.credentialEnv ?? options.env)[runtime.bearerTokenEnv];
}

async function rpc(
  options: MemberDelegateOptions,
  endpoint: string,
  method: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
): Promise<unknown> {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'a2a') {
    throw new Error('Agent 不是 A2A 运行方式');
  }
  const token = bearerTokenOf(options);
  if (runtime.bearerTokenEnv !== undefined && token === undefined) {
    throw new Error(`远程 Agent 所需的环境变量 ${runtime.bearerTokenEnv} 未设置`);
  }
  const response = await options.fetcher(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, params }),
    signal,
  });
  if (!response.ok) {
    throw new Error(`远程 Agent 请求失败（HTTP ${response.status}）`);
  }
  const envelope = recordOf(await response.json());
  if (envelope.error !== undefined) {
    throw new Error(`远程 Agent 返回错误：${JSON.stringify(envelope.error)}`);
  }
  return envelope.result;
}

function waitForPoll(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error('远程 Agent 已被中断'));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error('远程 Agent 已被中断'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, 500);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function settleRemoteTask(
  options: MemberDelegateOptions,
  endpoint: string,
  initial: unknown,
  signal: AbortSignal,
): Promise<string> {
  let current = initial;
  for (;;) {
    const text = resultTextOf(current);
    const state = terminalStateOf(current);
    if (recordOf(current).kind === 'message' || state === 'completed') {
      if (text === '') {
        throw new Error('远程 Agent 已完成，但没有返回文本结果');
      }
      return text;
    }
    if (state === 'failed' || state === 'canceled' || state === 'rejected') {
      throw new Error(`远程 Agent 未完成任务（状态：${state}）${text === '' ? '' : `：${text}`}`);
    }
    const id = recordOf(current).id;
    if (typeof id !== 'string' || id === '') {
      throw new Error('远程 Agent 返回了无法跟踪的任务');
    }
    await waitForPoll(signal);
    current = await rpc(options, endpoint, 'tasks/get', { id }, signal);
  }
}

function a2aDelegate(options: MemberDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'a2a') {
    throw new Error('Agent 不是 A2A 运行方式');
  }
  const delegate: MemberDelegate = async ({ task, signal }) => {
    const token = bearerTokenOf(options);
    const card = await probeA2aAgent(options.fetcher, runtime.agentCardUrl, token);
    const result = await rpc(
      options,
      card.endpoint,
      'message/send',
      {
        message: {
          kind: 'message',
          messageId: randomUUID(),
          role: 'user',
          parts: [{ kind: 'text', text: task }],
        },
      },
      signal,
    );
    return settleRemoteTask(options, card.endpoint, result, signal);
  };
  return Object.assign(delegate, { execution: memberExecutionOf(options.profile) });
}

export function memberDelegateFor(options: MemberDelegateOptions): MemberDelegate | undefined {
  if (options.profile.runtime.kind === 'topos') {
    return undefined;
  }
  return options.profile.runtime.kind === 'local-cli'
    ? localDelegate(options)
    : a2aDelegate(options);
}
