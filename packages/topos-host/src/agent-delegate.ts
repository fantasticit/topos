import { randomUUID } from 'node:crypto';

import type { MemberExecutionRuntime } from '@topos/core/protocol';
import type { AgentProfile, MemberDelegate } from '@topos/plugin-team';
import { probeA2aAgent, type A2aFetcher } from '@topos/plugin-team/node';

import { externalMemberDelegate, type MemberTaskRunner } from './member-external-delegate.js';

export interface MemberDelegateOptions {
  readonly profile: AgentProfile;
  /**
   * 本机命令行那条路的执行通道：**派一次外部任务并等它收场**。
   *
   * 由组合根交下来（`external-agent-runtime.ts` 那份 manager），进程、记账与收场都归
   * 那里管——这条路自己不再起进程、也不再自建一套任务账。不给即本机 Agent 这条路不可用，
   * 失败发生在真的要派活时，而不是装配时。
   */
  readonly runTask?: MemberTaskRunner | undefined;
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
 * Agent 配置 → 可以写进会话事件的最小运行身份。
 * 命令路径、远程地址与凭据都属于敏感部署细节，不进入协议。
 */
/**
 * 本机 Agent 那几家，各自的**显示名**。命令路径与地址不进这里，它们是敏感部署细节。
 *
 * **转出去是因为召唤那条路也要说出这个名字**（`summon-external-runtime.ts` 的拒绝
 * 三段式要点名"它指定的运行时是哪一家"）。各写一份的后果是同一家在两句话里两个名字，
 * 而用户没有任何办法知道说的是同一个东西。
 */
export const LOCAL_AGENT_LABELS = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity CLI',
} as const;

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
  const product = `本机 ${LOCAL_AGENT_LABELS[profile.runtime.provider]}`;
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

/**
 * 本机命令行那条路，**执行整个交给外部 Agent 插件的 provider**。
 *
 * 这里只剩两件事：按 provider 取那一份执行体，以及把它适配成团队那一口
 * （`member-external-delegate.ts`，为什么不再自建写在那份文件头上）。
 */
function localDelegate(options: MemberDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'local-cli') {
    throw new Error('Agent 不是本机运行方式');
  }
  if (options.runTask === undefined) {
    /*
     * **不静默降级。** 少了执行通道就是这台机器上派不动这一位，而一个"什么都不做的
     * 执行体"会让工作项以一份空结论收场——那比明说更难查。
     */
    throw new Error(`本机 ${LOCAL_AGENT_LABELS[runtime.provider]} 的执行通道不可用，无法派活。`);
  }
  const delegate = externalMemberDelegate({
    runTask: options.runTask,
    profile: options.profile,
    cwd: options.cwd,
  });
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
