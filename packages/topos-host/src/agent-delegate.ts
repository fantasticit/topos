import { randomUUID } from 'node:crypto';

import type { ProcessRunner } from '@topos/core';
import type { MemberExecutionRuntime } from '@topos/core/protocol';
import type { AgentProfile, MemberDelegate } from '@topos/plugin-team';
import { probeA2aAgent, type A2aFetcher } from '@topos/plugin-team/node';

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

function processFailure(
  provider: string,
  result: Awaited<ReturnType<ProcessRunner['run']>>,
): Error {
  const detail = (result.spawnError ?? result.stderr.trim()) || `退出码 ${String(result.exitCode)}`;
  return new Error(`${provider} 未能完成任务：${detail}`);
}

function codexText(stdout: string): string {
  let last = '';
  for (const line of stdout.split(/\r?\n/)) {
    try {
      const event = JSON.parse(line) as Record<string, unknown>;
      const item = event.item as Record<string, unknown> | undefined;
      if (event.type === 'item.completed' && item?.type === 'agent_message') {
        last = typeof item.text === 'string' ? item.text : last;
      }
    } catch {
      // `codex --json` 应为 JSONL；无法识别的一行留给后续有效事件兜底。
    }
  }
  if (last === '') {
    throw new Error('Codex 已退出，但没有返回最终回复');
  }
  return last;
}

function claudeText(stdout: string): string {
  try {
    const value = JSON.parse(stdout) as Record<string, unknown>;
    if (typeof value.result === 'string' && value.result.trim() !== '') {
      return value.result;
    }
  } catch {
    // 统一走下面那条明确错误。
  }
  throw new Error('Claude Code 已退出，但没有返回最终回复');
}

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

function localDelegate(options: MemberDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'local-cli') {
    throw new Error('Agent 不是本机运行方式');
  }
  const delegate: MemberDelegate = async ({ task, signal, member }) => {
    const writable = member.writable === true;
    const argv =
      runtime.provider === 'codex'
        ? [
            runtime.command,
            'exec',
            '--ephemeral',
            '--json',
            '-s',
            writable ? 'workspace-write' : 'read-only',
            '-C',
            options.cwd,
            task,
          ]
        : [
            runtime.command,
            '-p',
            '--output-format',
            'json',
            '--no-session-persistence',
            '--permission-mode',
            writable ? 'acceptEdits' : 'dontAsk',
            '--permission-prompts',
            'none',
            task,
          ];
    const result = await options.runner.run({
      argv,
      cwd: options.cwd,
      env: options.env,
      timeoutMs: 30 * 60_000,
      maxOutputBytes: 8 * 1_024 * 1_024,
      signal,
      detached: true,
    });
    if (result.exitCode !== 0 || result.outputTruncated) {
      throw processFailure(runtime.provider === 'codex' ? 'Codex' : 'Claude Code', result);
    }
    return runtime.provider === 'codex' ? codexText(result.stdout) : claudeText(result.stdout);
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
