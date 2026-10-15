/**
 * **成员由谁执行**：一位成员的 Agent 档案指定了外部运行方式时，把它翻成团队那一口
 * `MemberDelegate`（自宿主 `agent-delegate.ts` / `member-external-delegate.ts` 迁入，硬切 C6-4）。
 *
 *  - 内置运行方式：不需要执行体（成员按专家在本进程里跑），返回 `undefined`；
 *  - 远程 A2A：本插件自己发 JSON-RPC（`message/send` + 轮询 `tasks/get`）；
 *  - 本机命令行：交给向成员运行时槽贡献了 `local-cli` 的插件（`member-runtimes.ts`，G7）。
 *    没有贡献者、或有两个以上时成员当场失败，原因说清楚，不退回别的执行方式。
 */
import { randomUUID } from 'node:crypto';

import type { AgentProfile } from '../agent-profile.js';
import type { MemberDelegate } from '../member.js';
import {
  memberRuntimeOf,
  MEMBER_RUNTIMES_SLOT,
  type MemberRuntimeActivity,
  type MemberRuntimeTask,
} from '../member-runtimes.js';
import type { MemberExecutionRuntime } from '../protocol/member-frames.js';
import type { TeamMember } from '../types.js';
import { probeA2aAgent, type A2aFetcher } from './a2a-agent.js';

/** 槽访问的最小形状（`PluginExtensionSlotAccess`）。 */
export interface MemberRuntimeSlots {
  consumers(id: string): readonly { readonly owner: { readonly id: string }; value(): unknown }[];
}

export interface MemberDelegateOptions {
  readonly profile: AgentProfile;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly credentialEnv?: Readonly<Record<string, string>>;
  readonly fetcher: A2aFetcher;
  /** 本机运行方式经它找执行者；不给即这条路不可用。 */
  readonly slots?: MemberRuntimeSlots | undefined;
  /** 任务归属：本机运行时据它归属、取消与留痕。 */
  readonly sessionId?: string | undefined;
  readonly workspaceId?: string | undefined;
}

export function definedEnvironment(
  env: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/** 本机运行时的产品名（「Agent 运行时」那一档的四家）。 */
export const LOCAL_AGENT_LABELS: Readonly<Record<string, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity CLI',
};

function localLabelOf(provider: string): string {
  return LOCAL_AGENT_LABELS[provider] ?? provider;
}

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
 * 名单上那一列「谁在跑」的文字（进团长的系统提示词）。**只到运行方式与工作目录**：团长写工作项
 * 细节时要给出必读文件的路径，而那些路径的基准是成员那一侧的起点。
 */
export function memberRuntimeLabelOf(profile: AgentProfile): string | undefined {
  if (profile.runtime.kind === 'a2a') {
    return '远程 Agent 服务';
  }
  if (profile.runtime.kind !== 'local-cli') {
    return undefined;
  }
  const product = `本机 ${localLabelOf(profile.runtime.provider)}`;
  return profile.workdir === undefined ? product : `${product}，工作目录 ${profile.workdir}`;
}

const TAIL_LIMIT = 400;

/**
 * **这一位在本机能做到什么份上。**
 *
 * 判据与从前自建那条逐字相同，只是落点从 argv 换成了 provider 的入参：
 * `access: 'unrestricted'` 是用户在档案里显式交出这台机器，其余按成员的 `writable`
 * 分只读与可写两档。
 *
 * 够得着的目录两条来源合成一份：**换了工作目录时工作区根要单独加回去**（素材、上传件
 * 与交付落点都在那儿，而它此刻已不在 cwd 之下），加上档案上显式列的那几个。去重并保持
 * 顺序——重复交同一个目录不报错，但会让参数变长且难读。
 */
function levelOf(profile: AgentProfile, member: TeamMember): MemberRuntimeTask['access']['level'] {
  if (profile.access === 'unrestricted') {
    return 'full';
  }
  return member.writable === true ? 'workspace-write' : 'read-only';
}

function accessOf(
  profile: AgentProfile,
  member: TeamMember,
  workspaceRoot: string,
): MemberRuntimeTask['access'] {
  const level = levelOf(profile, member);
  const workdir = profile.workdir ?? workspaceRoot;
  const extraDirs = [
    ...new Set([
      ...(workdir === workspaceRoot ? [] : [workspaceRoot]),
      ...(profile.extraDirs ?? []),
    ]),
  ];
  return { level, ...(extraDirs.length === 0 ? {} : { extraDirs }) };
}

function clipTail(text: string, limit: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `…${one.slice(one.length - limit)}` : one;
}

/**
 * 没跑成那句话。**provider 自己说的优先**，它才知道这一次是怎么砸的。
 *
 * **这一层只答「发生了什么 · 为什么」，不答「下一步」**——「重新指派」这个动作只有团队
 * 那一侧知道它存在，由 `plugin-team` 的 `memberFailureReason` 统一补上。两边各写一遍的
 * 后果实测过：一段话里「重新指派」出现三次，中间还夹着一个由两处各收一次尾拼出来的
 * 「。。」。
 */
function failureOf(label: string, status: string, said: string | undefined): string {
  if (said !== undefined && said.trim() !== '') {
    return `${label} 未能完成这项任务，它返回的信息是：${clipTail(said, TAIL_LIMIT)}`;
  }
  if (status === 'cancelled') {
    return `${label} 的这一轮在交回结论前被停止`;
  }
  return `${label} 没有交回结论，通常是它在本机尚未完成登录，或启动时就退出了`;
}

function localRuntimeDelegate(options: MemberDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'local-cli') {
    throw new Error('Agent 不是本机运行方式');
  }
  const label = options.profile.displayName;
  return async ({ task, signal, member, workItemId, onProgress, onActivity }) => {
    const found = memberRuntimeOf(
      options.slots?.consumers(MEMBER_RUNTIMES_SLOT) ?? [],
      runtime.kind,
    );
    if (found.status !== 'found') {
      /*
       * **不退回别的执行方式**：退回的话用户以为活跑在本机那一家上，实际是别的东西在演它。
       * 两个以上贡献者同样不选（fail-closed，不按注册顺序裁决）。
       */
      throw new Error(
        found.status === 'missing'
          ? `本机 ${localLabelOf(runtime.provider)} 的执行通道不可用：执行这类成员的插件当前未启用`
          : `本机 ${localLabelOf(runtime.provider)} 的执行通道有多个提供方（${found.ownerIds.join(' / ')}），无法确定由谁执行`,
      );
    }
    const outcome = await found.runtime.run({
      profile: {
        id: options.profile.id,
        displayName: label,
        provider: runtime.provider,
        command: runtime.command,
        ...(options.profile.model === undefined ? {} : { model: options.profile.model }),
        ...(options.profile.effort === undefined ? {} : { effort: options.profile.effort }),
      },
      text: task,
      project: options.profile.workdir ?? options.cwd,
      access: accessOf(options.profile, member, options.cwd),
      // **谁领的这件活。** 产品名在 `profile.displayName` 上，这一格是团里的位置，两个都要。
      member: member.name,
      sessionId: options.sessionId ?? '',
      workspaceId: options.workspaceId ?? '',
      signal,
      ...(onProgress === undefined ? {} : { onProgress }),
      // 运行时的过程帧带上这件活的工作项标识，本插件据它并入这位成员的卡片。
      correlationKey: workItemId,
      ...(onActivity === undefined
        ? {}
        : {
            /*
             * **只收这件活自己的过程**：归并键对不上的条目一律丢掉——运行时交错了（或别的任务的
             * 过程串了进来）也不会画进这位成员的卡里。
             */
            onActivity: (activity: MemberRuntimeActivity) => {
              if (activity.key === workItemId) {
                onActivity(activity.entry);
              }
            },
          }),
    });
    if (outcome.status !== 'completed') {
      throw new Error(failureOf(label, outcome.status, outcome.error));
    }
    if (outcome.text.trim() === '') {
      // **不编一个结论**：跑完了却一个字都没说，正是要报出去的那件事。
      throw new Error(failureOf(label, outcome.status, outcome.error));
    }
    return outcome.text;
  };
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

/** 远程 A2A 成员请求失败的种类：调用方与用例按 `code` 区分，不读文案。 */
export type RemoteMemberErrorCode = 'remote-http-failed' | 'remote-rpc-error';

export class RemoteMemberError extends Error {
  readonly code: RemoteMemberErrorCode;
  /** 对端给的原始状态：HTTP 失败是 `{ status }`，JSON-RPC 错误是 `{ error }`。 */
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: RemoteMemberErrorCode, message: string, details: Record<string, unknown>) {
    super(message);
    this.name = 'RemoteMemberError';
    this.code = code;
    this.details = details;
  }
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
    throw new RemoteMemberError(
      'remote-http-failed',
      `远程 Agent 请求失败（HTTP ${response.status}）`,
      { status: response.status },
    );
  }
  const envelope = recordOf(await response.json());
  if (envelope.error !== undefined) {
    throw new RemoteMemberError(
      'remote-rpc-error',
      `远程 Agent 返回错误：${JSON.stringify(envelope.error)}`,
      { error: envelope.error },
    );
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
  return delegate;
}

export function memberDelegateFor(options: MemberDelegateOptions): MemberDelegate | undefined {
  if (options.profile.runtime.kind === 'topos') {
    return undefined;
  }
  const local = options.profile.runtime.kind === 'local-cli';
  const delegate = local ? localRuntimeDelegate(options) : a2aDelegate(options);
  return Object.assign(delegate, {
    execution: memberExecutionOf(options.profile),
    // 本机那一家在哪个目录里干活（成员卡抬头那一格）；远程服务没有本机目录。
    ...(local ? { project: options.profile.workdir ?? options.cwd } : {}),
  });
}
