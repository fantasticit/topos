/**
 * **会话输入认领（U19）的宿主落点**：一句输入在幂等合并之后、主模型解析之前，先问一遍
 * 插件要不要接手；队列控制面按「这条会话此刻归谁」转发。
 *
 * 宿主不认识任何认领者，也不读附注内容：附注按插件标识原样分发（只交给键名对应的那个
 * 插件），排队私有状态只交回排队的那个插件。认领失败原样抛给提交方——**绝不静默回落主模型**。
 */
import { randomUUID } from 'node:crypto';

import {
  openSessionContext,
  openSessionLog,
  SESSION_HOLDER_UNAVAILABLE_CODE,
  sessionHolderEvent,
  sessionHolderOf,
} from '@topos/core';
import {
  PLUGIN_SESSION_QUEUE_ACTIONS,
  type PluginSessionContextFragment,
  type PluginSessionPersona,
  type PluginSessionQueueAction,
  type PluginSessionRef,
} from '@topos/plugin-node-api';
import {
  actOnPluginSessionQueue,
  claimPluginSessionInput,
  materializePluginExternalInput,
  pluginSessionQueueDeclared,
} from '@topos/plugin-runtime';

import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { freezeInputPreferences } from './task-preferences-snapshot.js';
import { assertRestartAllowed } from './restart-readiness.js';
import { optionalString, optionalStringArray, requiredString } from './json-rpc.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import {
  beginClaimTurn,
  publishedQueueOf,
  rememberSessionHolder,
  recordSessionClaim,
  releaseSessionClaim,
  sessionClaimantOf,
} from './plugin-session-control.js';
import { userTurnFrame } from './session-frames.js';
import { turnJournalOf } from './plugin-session-presenter.js';
import { closeSteering, openSteering, type SteerDelivery } from './run-steer.js';
import { sessionContextOf } from './session-engine-context.js';
import { sessionPersonaOf } from './session-engine-persona.js';
import { engineNeedsNewSession, engineUnclaimed } from './session-engines.js';
import { cancelOrphanedSummon, settledSummonSweeps } from './summon-release.js';
import type { QueuedInput } from './types.js';

const QUEUE_PREFIX = 'session.queue.';

function transformFor(host: ToposHost, session: PluginSessionRef) {
  return async (text: string): Promise<string> =>
    materializePluginExternalInput(
      host.pluginContributions,
      openSessionContext(await host.workspaceOf(session.workspaceId), {
        sessionId: session.sessionId,
      }),
      text,
    );
}

const SESSION_HOLDER_DECLINED_MESSAGE =
  '此会话由插件处理，但插件这次没有接手这条输入。请稍后重试；如仍无法继续，请在「插件」页停用后重新启用该插件。';

/**
 * 归属插件缺席：**只回错误码与插件标识**，不拼给人看的话（design §23.15 主会话裁定 ①）。App 与命令行
 * 各自按自己的插件目录解析显示名，再经 core `sessionHolderNotice` 拼出三段式。
 */
function holderUnavailable(pluginId: string): HostError {
  return new HostError(SESSION_HOLDER_UNAVAILABLE_CODE, SESSION_HOLDER_UNAVAILABLE_CODE, {
    rpcCode: -32010,
    httpStatus: 409,
    details: { pluginId },
  });
}

/** 归属插件此刻是否在场：已启用、且有一代 active 的会话输入认领。按归属事实判断，不按名字猜。 */
async function holderPresent(host: ToposHost, pluginId: string): Promise<boolean> {
  const registry = host.pluginContributions;
  if (registry === undefined || !(await enabledPluginIdsOf(host)).has(pluginId)) {
    return false;
  }
  return registry
    .list('session-input')
    .some(
      (record) =>
        record.plugin.id === pluginId && registry.generationState(record.plugin) === 'active',
    );
}

/** 点名引擎的一句随选择交给拥有者的两样东西：会话召唤的人格与插件贡献的上下文。 */
interface EngineHandoff {
  readonly persona?: PluginSessionPersona | undefined;
  readonly context?: readonly PluginSessionContextFragment[] | undefined;
}

function claimInputOf(input: QueuedInput, handoff: EngineHandoff) {
  const { persona, context } = handoff;
  return {
    id: input.id,
    text: input.text,
    at: input.at,
    preapproved: input.preapproval !== undefined,
    ...(input.inputId === undefined ? {} : { inputId: input.inputId }),
    ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
    ...(input.claimState === undefined ? {} : { claimState: input.claimState }),
    ...(input.engine === undefined
      ? {}
      : {
          engine: {
            ...input.engine,
            ...(persona === undefined ? {} : { persona }),
            ...(context === undefined || context.length === 0 ? {} : { context }),
          },
        }),
  };
}

/** 没人认领时：点了引擎的一句、已归属的会话都拒收；只有两者皆无才交主模型。 */
function assertUnheld(input: QueuedInput, holder: string | undefined): void {
  if (input.engine !== undefined) {
    // 点了名的拥有者没接手：拒收，绝不交主模型或本机文本客户端。
    throw engineUnclaimed(input.engine.owner);
  }
  if (holder !== undefined) {
    // 已归属的会话不交主模型：认领者在场却没接手，同样 fail-closed。
    throw new HostError(SESSION_HOLDER_UNAVAILABLE_CODE, SESSION_HOLDER_DECLINED_MESSAGE, {
      rpcCode: -32010,
      httpStatus: 409,
      details: { pluginId: holder, declined: true },
    });
  }
}

/**
 * 点了引擎的一句在问认领之前先过这道：归属不转让——已归别的插件的会话要求换新会话；拥有者
 * 不在场即拒。都不写任何东西。没有归属的会话（含已有对话的）照常交拥有者按轮认领：选引擎只
 * 决定这一句由谁执行，不改会话归属。过了这道再取会话召唤的人格（解析不动即拒），最后收齐
 * 插件贡献的上下文（失败的那份不带，不拒），一并交回调用方。
 */
async function assertEngineTarget(
  host: ToposHost,
  session: PluginSessionRef,
  input: QueuedInput & { readonly engine: NonNullable<QueuedInput['engine']> },
  holder: string | undefined,
): Promise<EngineHandoff> {
  const owner = input.engine.owner;
  if (holder !== undefined && holder !== owner) {
    throw engineNeedsNewSession(owner);
  }
  if (!(await holderPresent(host, owner))) {
    throw engineUnclaimed(owner);
  }
  const persona = await sessionPersonaOf(host, session.workspaceId, session.sessionId);
  const context = await sessionContextOf(host, session.workspaceId, session.sessionId, input.text);
  return { persona, context };
}

/**
 * 先写归属事实再启动：认领者此后缺席，这条会话不会落到主模型上。只有认领者明确要整会话持有
 * （`holdSession`）才写；点了引擎的一句本身不构成持有。
 * 认领者可能已在认领中自己写过（绑定与留痕一次追加），重读一次，归属事实只留一条。
 */
async function holdSession(
  host: ToposHost,
  log: ReturnType<typeof openSessionLog>,
  sessionId: string,
  pluginId: string,
): Promise<void> {
  if (sessionHolderOf(await log.records()) === undefined) {
    await log.append([sessionHolderEvent(pluginId, Date.now())]);
  }
  rememberSessionHolder(host, sessionId, pluginId);
}

/**
 * 认领者交回了插话入口就登记这一轮收插话（`run-steer.ts`），插话那一句记在这一轮的账上；没交回
 * 即清掉上一轮可能留下的登记，界面据此禁用插话。须在发 `running` 之前。
 */
function registerClaimSteer(
  host: ToposHost,
  sessionId: string,
  steer: ((input: SteerDelivery) => Promise<boolean>) | undefined,
  turnRunId: string | undefined,
): void {
  if (steer === undefined) {
    closeSteering(host, sessionId, 'idle');
    return;
  }
  openSteering(host, sessionId, {
    kind: 'plugin',
    deliver: steer,
    journal: () =>
      turnRunId === undefined ? undefined : turnJournalOf(host, sessionId, turnRunId),
  });
}

/**
 * 问一遍。认领了返回 `true`（这一句已经交出去或排进平台队列），没人认领返回 `false`，
 * 由调用方交主模型。带引擎选择的一句永远不返回 `false`：要么交给拥有者，要么抛错。
 */
export async function claimSessionInput(
  host: ToposHost,
  sessionId: string,
  input: QueuedInput,
  fromQueue: boolean,
): Promise<boolean> {
  const record = host.sessions.require(sessionId);
  const session = { sessionId, workspaceId: record.workspaceId };
  /*
   * 召唤提供方已停用的会话先取消召唤、收回代管方，再问认领：不然代管方照旧认领这一句，
   * 用户停掉的那个插件交出去的执行方仍在替它作答。排着的排空扫描先等它做完。
   */
  await settledSummonSweeps(host);
  await cancelOrphanedSummon(host, await host.workspaceOf(record.workspaceId), sessionId);
  // 会话归属事实只从日志读：宿主重启、换宿主打开都是同一个判据，不依赖内存认领表。
  const log = openSessionLog({
    store: (await host.workspaceOf(record.workspaceId)).events,
    sessionId,
  });
  const holder = sessionHolderOf(await log.records());
  if (holder !== undefined) {
    rememberSessionHolder(host, sessionId, holder);
    if (!(await holderPresent(host, holder))) {
      throw holderUnavailable(holder);
    }
  }
  // 点了引擎的一句：会话召唤的人格与插件贡献的上下文随选择一起只交给拥有者；召唤解析不动当场抛，
  // 不启动执行方。
  const handoff: EngineHandoff =
    input.engine === undefined
      ? {}
      : await assertEngineTarget(host, session, { ...input, engine: input.engine }, holder);
  if (host.pluginContributions === undefined) {
    return false;
  }
  // 认领者的会话状态挂在它的生命周期上；先确保用户作用域已经打开。
  await openHostPluginUserScope(host);
  // 点了引擎的一句与已归属的会话同一机制：只问那一个插件。
  const only = holder ?? input.engine?.owner;
  // 按轮认领时这一句就是一轮运行；标识预先分配，认领者的呈现帧与平台的生命周期帧共用它。
  const turnRunId = `turn-${randomUUID()}`;
  const result = await claimPluginSessionInput(
    host.pluginContributions,
    {
      session,
      input: claimInputOf(input, handoff),
      fromQueue,
      phase: record.phase,
      backlog: host.sessions.hasBacklog(sessionId),
      turn: { runId: turnRunId },
      transformInput: transformFor(host, session),
      ...(only === undefined ? {} : { heldBy: only }),
    },
    await enabledPluginIdsOf(host),
  );
  if (result.kind === 'unclaimed') {
    assertUnheld(input, holder);
    return false;
  }
  await freezeInputPreferences(host, sessionId);
  assertRestartAllowed(host);
  if (result.kind === 'queued') {
    host.sessions.enqueue(sessionId, {
      ...input,
      claimState: { pluginId: result.plugin.id, state: result.state },
    });
    host.emitQueue(sessionId);
    return true;
  }
  if (result.holdSession && holder === undefined) {
    await holdSession(host, log, sessionId, result.plugin.id);
  }
  const claim = recordSessionClaim(host, sessionId, result.plugin.id);
  const userFrame = userTurnFrame(input.text, input.at);
  claim.userFrameIds.set(input.id, userFrame.runId);
  host.emitFrame(sessionId, userFrame);
  const perTurn = !result.holdSession && holder === undefined;
  registerClaimSteer(host, sessionId, result.steer, perTurn ? turnRunId : undefined);
  host.emitStatus(sessionId, 'running');
  if (perTurn) {
    beginClaimTurn(host, sessionId, claim, turnRunId);
    // 改前快照就绪之后才放执行方开写（U07）。
    await claim.turn?.changes;
  }
  try {
    result.start();
  } catch (error) {
    releaseSessionClaim(host, sessionId);
    host.emitStatus(sessionId, 'idle', String(error), undefined, userFrame.runId);
    throw error;
  }
  return true;
}

/**
 * `session.queue.*`：本会话的认领者自带队列、且此刻发布着快照时转给它；否则返回
 * `undefined`，由平台自己的队列处理。**别的插件永远拿不到这条会话的队列。**
 */
export async function forwardSessionQueue(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (!method.startsWith(QUEUE_PREFIX)) {
    return undefined;
  }
  const sessionId = requiredString(params, 'sessionId');
  const claimant = sessionClaimantOf(host, sessionId);
  const workspaceId = host.sessions.get(sessionId)?.workspaceId;
  if (
    claimant === undefined ||
    workspaceId === undefined ||
    publishedQueueOf(host, sessionId) === undefined ||
    !pluginSessionQueueDeclared(host.pluginContributions, claimant)
  ) {
    return undefined;
  }
  const action = method.slice(QUEUE_PREFIX.length);
  if (!PLUGIN_SESSION_QUEUE_ACTIONS.includes(action as PluginSessionQueueAction)) {
    throw new Error('不支持此队列操作。');
  }
  const session = { sessionId, workspaceId };
  const id = optionalString(params, 'id');
  const ids = optionalStringArray(params, 'ids');
  const text = optionalString(params, 'text');
  return actOnPluginSessionQueue(
    host.pluginContributions,
    claimant,
    session,
    action as PluginSessionQueueAction,
    {
      ...(id === undefined ? {} : { id }),
      ...(ids === undefined ? {} : { ids }),
      ...(text === undefined ? {} : { text }),
    },
    { transformInput: transformFor(host, session) },
  );
}

/**
 * `session.holder`：这条会话的归属插件标识（日志里的归属事实），没有即 `null`。界面打开会话即按它
 * 对上插件目录当前状态判断能不能继续，不等提交。只回标识，不回任何给人看的话。
 */
export async function sessionHolderFor(
  host: ToposHost,
  sessionId: string,
  workspaceId?: string,
): Promise<{ readonly pluginId: string | null }> {
  const target =
    workspaceId ?? host.sessions.get(sessionId)?.workspaceId ?? host.selectedWorkspaceId;
  if (target === null || target === undefined) {
    return { pluginId: null };
  }
  try {
    const log = openSessionLog({ store: (await host.workspaceOf(target)).events, sessionId });
    return { pluginId: sessionHolderOf(await log.records()) ?? null };
  } catch {
    return { pluginId: null };
  }
}

/** 把日志里的归属事实记进内存表，有归属就再发一份队列快照。读不出按没有归属处理。 */
export async function primeSessionHolder(host: ToposHost, sessionId: string): Promise<void> {
  const { pluginId } = await sessionHolderFor(host, sessionId);
  if (pluginId !== null) {
    rememberSessionHolder(host, sessionId, pluginId);
    host.emitQueue(sessionId);
  }
}
