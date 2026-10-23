/**
 * **召唤一位外部运行方式的自建 Agent 时，这条会话真的交给那个运行时**（C8-4，自宿主
 * `summon-external-runtime.ts` 迁入）。
 *
 * 用户那句原话是判据：「任务必须是由指定的 agent 运行时完成」。召唤改选落定时（平台的
 * `transition`），本插件按档案上的运行方式经成员运行时槽（G7）找到承担它的那一个贡献者，
 * 把整条会话交给它接管（`adoptSession`）；此后每一句由它认领，主模型这条路走不到。
 *
 * ## 三种结局，一个都不许是「安静地退回主模型」
 *
 * 1. **内置运行方式**：人格替换（`summon-catalog.ts`），这里只把此前的接管收回。
 * 2. **本机命令行**且槽上有恰好一个贡献者：交给它；它自己判断那一档里有没有可用的运行时。
 * 3. **其余**（贡献者不在 / 有歧义 / 远程 A2A）：当场拒，按三段式说出下一步。
 *
 * 退回的话用户以为活跑在指定的运行时上，实际是主模型在演它——两者的产出、能碰的文件、花掉的钱
 * 都不是一回事，而没有任何一处会报错。
 */
import type { WorkspaceContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginSummonTransitionContext } from '@topos/plugin-node-api';

import type { AgentProfile } from '../agent-profile.js';
import {
  memberRuntimeOf,
  MEMBER_RUNTIMES_SLOT,
  sessionRuntimesOf,
  type MemberRuntimeSessionProfile,
} from '../member-runtimes.js';
import { LOCAL_AGENT_LABELS } from './member-delegates.js';

/** 拒绝那句话的三段（`control/rules/user-facing-copy.md`：发生了什么 / 为什么 / 下一步）。 */
export interface SummonTakeoverCopy {
  readonly what: string;
  readonly why: string;
  readonly next: string;
}

export function summonTakeoverMessage(copy: SummonTakeoverCopy): string {
  return `${copy.what}${copy.why}${copy.next}`;
}

/** 档案上指定的运行方式，说成用户读得懂的名字。命令路径不进这句话（敏感部署细节）。 */
function runtimeLabelOf(profile: AgentProfile): string {
  const runtime = profile.runtime;
  if (runtime.kind === 'local-cli') {
    return LOCAL_AGENT_LABELS[runtime.provider] ?? runtime.provider;
  }
  return '远程 Agent 服务';
}

/** 远程 A2A 今天召唤不进对话：它只能作为小队成员承接任务。 */
export function remoteTakeoverCopy(profile: AgentProfile): SummonTakeoverCopy {
  return {
    what: `Agent「${profile.displayName}」的任务由远程 Agent 服务执行，当前无法召唤它到对话中。`,
    why: '对话中的每一句都必须交给它指定的运行时执行，而远程 Agent 服务目前只能作为 Agent 小队的成员承接任务。',
    next: '请打开「智能体」页的「Agent 小队」，把它加入一个小队后召唤该小队；若要在对话中直接使用，请改选一位由本机 Agent 运行时执行的 Agent。',
  };
}

/** 执行这类运行方式的插件不在（停用、未装）或有不止一个。 */
export function takeoverUnavailableCopy(
  profile: AgentProfile,
  ambiguous: boolean,
): SummonTakeoverCopy {
  const label = runtimeLabelOf(profile);
  return {
    what: `Agent「${profile.displayName}」的任务由「${label}」执行，当前无法召唤它。`,
    why: ambiguous
      ? `有多个插件都声明能执行「${label}」，无法确定由哪一个接管本会话。`
      : `执行「${label}」的插件当前未启用，本会话无法把任务交给它指定的运行时。`,
    next: ambiguous
      ? '请打开「插件」页，只保留一个提供 Agent 运行时的插件后重新召唤。'
      : '请打开「插件」页，启用提供 Agent 运行时的插件后重新召唤。',
  };
}

/** 走到主模型装配时的兜底：接管没有生效（例如插件后来被停用，或这条会话是旧会话）。 */
export function takeoverNotRoutedCopy(profile: AgentProfile): SummonTakeoverCopy {
  return {
    what: `本会话召唤的 Agent「${profile.displayName}」的任务由「${runtimeLabelOf(profile)}」执行，当前无法在本对话中继续。`,
    why: '本会话尚未接入它指定的运行时；继续执行会由主对话的模型代为作答，而不是由指定的运行时完成任务。',
    next: '请在输入框的「+ → Agent」中取消召唤后重新召唤这一位；若它指定的运行时尚未配置，请先在「智能体」页的「Agent 运行时」中配置并启用。',
  };
}

function sessionProfileOf(profile: AgentProfile): MemberRuntimeSessionProfile {
  const runtime = profile.runtime;
  return {
    id: profile.id,
    displayName: profile.displayName,
    provider: runtime.kind === 'local-cli' ? runtime.provider : '',
    ...(runtime.kind === 'local-cli' ? { command: runtime.command } : {}),
    ...(profile.workdir === undefined ? {} : { workdir: profile.workdir }),
    instructions: profile.instructions,
  };
}

/** 接管这一位的那一个贡献者（插件 id）；接管不了就当场拒。内置运行方式不需要接管。 */
function adopterFor(
  context: PluginSummonTransitionContext,
  profile: AgentProfile | undefined,
): string | undefined {
  if (profile === undefined || profile.runtime.kind === 'topos') {
    return undefined;
  }
  if (profile.runtime.kind === 'a2a') {
    throw new ControlError(
      'SUMMON_RUNTIME_UNSUPPORTED',
      summonTakeoverMessage(remoteTakeoverCopy(profile)),
    );
  }
  const found = memberRuntimeOf(
    context.slots.consumers(MEMBER_RUNTIMES_SLOT),
    profile.runtime.kind,
  );
  if (found.status !== 'found' || found.runtime.adoptSession === undefined) {
    throw new ControlError(
      'SUMMON_NEEDS_CAPABILITY',
      summonTakeoverMessage(takeoverUnavailableCopy(profile, found.status === 'ambiguous')),
    );
  }
  return found.ownerId;
}

/**
 * 召唤改选落定时的接管：交给接管这一位的贡献者，其余实现了接管的贡献者一律收回（换走、取消召唤、
 * 换成内置运行方式的那一位都要收回——不收的后果是这条会话再也回不到主模型）。
 */
export async function transitionSummonTakeover(
  context: PluginSummonTransitionContext,
  /** `context.next` 指向的自建 Agent 档案；指向小队或不指向本目录即 `undefined`。 */
  profile: AgentProfile | undefined,
): Promise<void> {
  const adopter = adopterFor(context, profile);
  const runtimes = sessionRuntimesOf(context.slots.consumers(MEMBER_RUNTIMES_SLOT));
  const workspace: WorkspaceContext = context.workspace;
  const chain = runtimes.reduceRight<() => Promise<void>>(
    (inner, { ownerId, runtime }) =>
      () =>
        runtime.adoptSession!({
          workspaceId: workspace.workspaceId,
          workspaceRoot: workspace.scope.root,
          sessionId: context.sessionId,
          ...(ownerId === adopter && profile !== undefined
            ? { profile: sessionProfileOf(profile) }
            : {}),
          commit: inner,
        }),
    /*
     * 接管的那一个登记为代管方：本插件以后停用、来不及自己收回时，平台据它取消召唤并让它解绑
     * （不登记的后果是那条会话一直被它认领下去）。
     */
    () =>
      context.commit(
        adopter === undefined || profile === undefined ? undefined : { delegates: [adopter] },
      ),
  );
  await chain();
}
