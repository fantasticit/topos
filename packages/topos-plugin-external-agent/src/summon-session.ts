/**
 * **召唤一位由本机命令行执行的 Agent 时，这条会话整条交给本插件**（C8-4，自宿主
 * `summon-external-runtime.ts` 迁入；经团队插件成员运行时槽的 `adoptSession` 调到这里）。
 *
 * 绑上之后本插件的会话输入认领接管每一句（`node/session-input/bound-session.ts`），主模型这条路
 * 一次都走不到。召唤方（团队插件）只交档案上的几格事实；绑定、留痕、在飞任务都归这里。
 *
 * ## 为什么「用哪个运行时」以「Agent 运行时」那一档为准，而不是档案上那行命令
 *
 * 档案上的命令是**建这位 Agent 那一刻**从那一档抄下来的。用户后来在那一页把程序路径改了，
 * 档案上那一行就是旧的。**那一档是唯一真相**，因此按厂家回到那一档上取当下那一份；命令完全
 * 相同的那一条优先，好让同一家配了两条时不乱挑。
 *
 * ## 同一位重复召唤时不动它
 *
 * 解绑会把 `taskId` 一起丢掉，而外部那一侧的会话续接正是靠它。再选一次同一位就把上下文清掉，
 * 用户只会觉得「它忘了刚才说过的话」。
 */
import { ControlError } from '@topos/core/plugin-control';
import { pluginEventType } from '@topos/plugin-contract';

import { readExternalConfig } from './config.js';
import type { AgentProfile as ExternalRuntimeProfile } from './ports.js';
import { runExternalSubmissionExclusive } from './direct.js';
import type { ExternalSummonPorts } from './plugin-lifecycle.js';
import {
  bindExternalSession,
  clearExternalBinding,
  readExternalBinding,
  type ExternalSessionBinding,
} from './session-binding.js';
import { EXTERNAL_AGENT_PLUGIN_ID } from './session-events.js';

/**
 * 召唤绑定的留痕：交给运行时的行为指令随绑定一起落进会话日志（「模型可见即已记录」的同一条
 * 规矩——外部运行时收到的正文前缀能从日志重建）。不进模型、不上屏。
 */
export const EXTERNAL_SUMMON_BINDING_EVENT = pluginEventType(EXTERNAL_AGENT_PLUGIN_ID, 'binding');

/** 召唤方交来的那一位（与团队插件 `MemberRuntimeSessionProfile` 结构对齐，不依赖它的包）。 */
export interface ExternalSummonProfile {
  readonly id: string;
  readonly displayName: string;
  readonly provider: string;
  readonly command?: string | undefined;
  readonly workdir?: string | undefined;
  readonly instructions: string;
}

export interface ExternalSummonRequest {
  readonly workspaceId: string;
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly profile?: ExternalSummonProfile | undefined;
  commit(): Promise<void>;
}

/** 本机运行时的产品名（「Agent 运行时」那一档的四家）。认不出的退回原样。 */
const LOCAL_AGENT_LABELS: Readonly<Record<string, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  antigravity: 'Antigravity CLI',
};

/** 拒绝那句话的三段（发生了什么 / 为什么 / 下一步）。 */
export interface ExternalSummonCopy {
  readonly what: string;
  readonly why: string;
  readonly next: string;
}

/**
 * 「那一档里没有可用的运行时」。第三段指到屏幕上真有的那两级：一级导航「智能体」、它左栏
 * 「运行环境」下的「Agent 运行时」。
 */
export function runtimeUnavailableCopy(profile: ExternalSummonProfile): ExternalSummonCopy {
  const label = LOCAL_AGENT_LABELS[profile.provider] ?? profile.provider;
  return {
    what: `Agent「${profile.displayName}」的任务由外部运行时执行，当前无法召唤它。`,
    why: `它指定的运行时是「${label}」，而「Agent 运行时」中没有已启用的对应运行时——它可能尚未配置，也可能已被停用。`,
    next: `请打开「智能体」页的「Agent 运行时」，配置并启用「${label}」后重新召唤。`,
  };
}

/** 那一档里当下用得上的那一条：命令完全相同的优先，否则退到同一家里第一条启用着的。 */
export function runtimeProfileOf(
  runtimes: readonly ExternalRuntimeProfile[],
  profile: Pick<ExternalSummonProfile, 'provider' | 'command'>,
): ExternalRuntimeProfile | undefined {
  const sameProvider = runtimes.filter((one) => one.enabled && one.provider === profile.provider);
  return sameProvider.find((one) => one.command === profile.command) ?? sameProvider[0];
}

/** 解绑之前先把在飞的那条任务掐掉；掐不动（已自己收场）不拖累这次改选。 */
async function stopBoundTask(
  ports: ExternalSummonPorts,
  request: ExternalSummonRequest,
  taskId: string | undefined,
): Promise<void> {
  if (taskId === undefined) {
    return;
  }
  await ports.runtime
    .cancelTask(taskId, request.sessionId, request.workspaceId)
    .catch(() => undefined);
}

async function recordBinding(
  ports: ExternalSummonPorts,
  request: ExternalSummonRequest,
  binding: ExternalSessionBinding,
): Promise<void> {
  const session = await ports.runtime.openSession(request.workspaceId, request.sessionId);
  await session.log.append([
    {
      type: 'extension',
      extType: EXTERNAL_SUMMON_BINDING_EVENT,
      at: Date.now(),
      payload: {
        agent: binding.agent,
        project: binding.project,
        summoned: binding.summoned ?? null,
        instructions: binding.instructions ?? '',
      },
      modelProjection: { version: 1, kind: 'none' },
      uiPresentation: { version: 1, kind: 'none' },
    },
  ]);
}

async function release(
  ports: ExternalSummonPorts,
  request: ExternalSummonRequest,
  existing: ExternalSessionBinding | undefined,
): Promise<void> {
  const scope = { userId: ports.userId, workspaceId: request.workspaceId };
  /*
   * 取消召唤 / 换成小队 / 换成内置运行方式的那一位，都要解绑：不解的后果是这条会话永远回不到
   * 主模型——认领只看绑定在不在。
   */
  await clearExternalBinding(ports.docs, request.sessionId, scope);
  try {
    await request.commit();
  } catch (cause) {
    if (existing !== undefined) {
      await bindExternalSession(ports.docs, existing);
    }
    throw cause;
  }
  await stopBoundTask(ports, request, existing?.taskId);
}

async function adopt(
  ports: ExternalSummonPorts,
  request: ExternalSummonRequest,
  profile: ExternalSummonProfile,
  existing: ExternalSessionBinding | undefined,
): Promise<void> {
  const runtime = runtimeProfileOf((await readExternalConfig(ports.docs)).profiles, profile);
  if (runtime === undefined) {
    const copy = runtimeUnavailableCopy(profile);
    throw new ControlError('SUMMON_RUNTIME_UNAVAILABLE', `${copy.what}${copy.why}${copy.next}`);
  }
  const project = profile.workdir ?? request.workspaceRoot;
  if (
    existing?.agent === runtime.id &&
    existing.project === project &&
    existing.instructions === profile.instructions &&
    existing.summoned === profile.id
  ) {
    await request.commit();
    return;
  }
  const scope = { userId: ports.userId, workspaceId: request.workspaceId };
  await clearExternalBinding(ports.docs, request.sessionId, scope);
  const next: ExternalSessionBinding = {
    engine: 'external',
    userId: ports.userId,
    workspaceId: request.workspaceId,
    sessionId: request.sessionId,
    agent: runtime.id,
    project,
    instructions: profile.instructions,
    summoned: profile.id,
  };
  try {
    await bindExternalSession(ports.docs, next);
    await request.commit();
  } catch (cause) {
    await clearExternalBinding(ports.docs, request.sessionId, scope);
    if (existing !== undefined) {
      await bindExternalSession(ports.docs, existing);
    }
    throw cause;
  }
  await recordBinding(ports, request, next);
  await stopBoundTask(ports, request, existing?.taskId);
}

/**
 * 这次召唤改选落定之后，这条会话该不该绑给本插件。与会话输入认领共用同一把提交锁：切换的
 * clear → bind 间隙里到达的一句会等转换结束，不会把「暂时没有」当成结论落到主模型。
 */
export async function adoptExternalSummonSession(
  ports: ExternalSummonPorts | undefined,
  request: ExternalSummonRequest,
): Promise<void> {
  if (ports === undefined) {
    if (request.profile !== undefined) {
      throw new ControlError(
        'SUMMON_RUNTIME_UNAVAILABLE',
        '外部 Agent 运行时尚未就绪，当前无法召唤这位 Agent。请稍后重试。',
      );
    }
    // 运行时没开就不会有绑定被认领：直接落定。
    await request.commit();
    return;
  }
  await runExternalSubmissionExclusive(
    ports.docs,
    ports.userId,
    request.sessionId,
    request.workspaceId,
    async () => {
      const existing = await readExternalBinding(ports.docs, request.sessionId, {
        userId: ports.userId,
        workspaceId: request.workspaceId,
      });
      if (request.profile === undefined) {
        await release(ports, request, existing);
        return;
      }
      await adopt(ports, request, request.profile, existing);
    },
  );
}

/**
 * **平台收回**（召唤提供方已停用，召唤由平台取消；session-input 贡献的 `release`）。
 *
 * 只收召唤来的绑定（`summoned` 在）：固定执行引擎的会话不是召唤给的，召唤取消与它无关。
 * 与认领共用同一把提交锁，收回之后到达的一句读到的就是「没有绑定」，不会再被本插件认领。
 */
export async function releaseExternalSummonSession(
  ports: ExternalSummonPorts | undefined,
  session: { readonly sessionId: string; readonly workspaceId: string },
): Promise<void> {
  if (ports === undefined) {
    return;
  }
  const scope = { userId: ports.userId, workspaceId: session.workspaceId };
  await runExternalSubmissionExclusive(
    ports.docs,
    ports.userId,
    session.sessionId,
    session.workspaceId,
    async () => {
      const existing = await readExternalBinding(ports.docs, session.sessionId, scope);
      if (existing?.summoned === undefined) {
        return;
      }
      await clearExternalBinding(ports.docs, session.sessionId, scope);
      if (existing.taskId !== undefined) {
        await ports.runtime
          .cancelTask(existing.taskId, session.sessionId, session.workspaceId)
          .catch(() => undefined);
      }
    },
  );
}
