/**
 * **会话输入认领（U19）的宿主落点**：一句输入在幂等合并之后、主模型解析之前，先问一遍
 * 插件要不要接手；队列控制面按「这条会话此刻归谁」转发。
 *
 * 宿主不认识任何认领者，也不读附注内容：附注按插件标识原样分发（只交给键名对应的那个
 * 插件），排队私有状态只交回排队的那个插件。认领失败原样抛给提交方——**绝不静默回落主模型**。
 */
import {
  openSessionContext,
  openSessionLog,
  SESSION_HOLDER_UNAVAILABLE_CODE,
  SESSION_HOLDER_UNAVAILABLE_MESSAGE,
  sessionHolderEvent,
  sessionHolderOf,
} from '@topos/core';
import {
  PLUGIN_SESSION_QUEUE_ACTIONS,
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
import { optionalString, optionalStringArray, requiredString } from './json-rpc.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import {
  publishedQueueOf,
  rememberSessionHolder,
  recordSessionClaim,
  releaseSessionClaim,
  sessionClaimantOf,
} from './plugin-session-control.js';
import { userTurnFrame } from './session-frames.js';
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
 * 归属插件缺席。**错误码 + 归属插件标识**就是给界面的全部事实（design §23.15 主会话裁定 ①）：
 * 界面按插件目录解析显示名拼三段式；消息只是不认识这个码的调用方的通用退路，不含任何名字。
 */
function holderUnavailable(pluginId: string): HostError {
  return new HostError(SESSION_HOLDER_UNAVAILABLE_CODE, SESSION_HOLDER_UNAVAILABLE_MESSAGE, {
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

/**
 * 问一遍。认领了返回 `true`（这一句已经交出去或排进平台队列），没人认领返回 `false`，
 * 由调用方交主模型。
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
  if (host.pluginContributions === undefined) {
    return false;
  }
  // 认领者的会话状态挂在它的生命周期上；先确保用户作用域已经打开。
  await openHostPluginUserScope(host);
  const result = await claimPluginSessionInput(
    host.pluginContributions,
    {
      session,
      input: {
        id: input.id,
        text: input.text,
        at: input.at,
        preapproved: input.preapproval !== undefined,
        ...(input.inputId === undefined ? {} : { inputId: input.inputId }),
        ...(input.annotations === undefined ? {} : { annotations: input.annotations }),
        ...(input.claimState === undefined ? {} : { claimState: input.claimState }),
      },
      fromQueue,
      phase: record.phase,
      backlog: host.sessions.hasBacklog(sessionId),
      transformInput: transformFor(host, session),
      ...(holder === undefined ? {} : { heldBy: holder }),
    },
    await enabledPluginIdsOf(host),
  );
  if (result.kind === 'unclaimed') {
    if (holder !== undefined) {
      // 已归属的会话不交主模型：认领者在场却没接手，同样 fail-closed。
      throw new HostError(SESSION_HOLDER_UNAVAILABLE_CODE, SESSION_HOLDER_DECLINED_MESSAGE, {
        rpcCode: -32010,
        httpStatus: 409,
        details: { pluginId: holder },
      });
    }
    return false;
  }
  if (result.kind === 'queued') {
    host.sessions.enqueue(sessionId, {
      ...input,
      claimState: { pluginId: result.plugin.id, state: result.state },
    });
    host.emitQueue(sessionId);
    return true;
  }
  if (result.holdSession && holder === undefined) {
    // 先写归属事实再启动：认领者此后缺席，这条会话不会落到主模型上。
    await log.append([sessionHolderEvent(result.plugin.id, Date.now())]);
    rememberSessionHolder(host, sessionId, result.plugin.id);
  }
  recordSessionClaim(host, sessionId, result.plugin.id);
  host.emitFrame(sessionId, userTurnFrame(input.text, input.at));
  host.emitStatus(sessionId, 'running');
  try {
    result.start();
  } catch (error) {
    releaseSessionClaim(host, sessionId);
    host.emitStatus(sessionId, 'idle', String(error));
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
