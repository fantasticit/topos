/**
 * **会话输入认领（U19）的宿主落点**：一句输入在幂等合并之后、主模型解析之前，先问一遍
 * 插件要不要接手；队列控制面按「这条会话此刻归谁」转发。
 *
 * 宿主不认识任何认领者，也不读附注内容：附注按插件标识原样分发（只交给键名对应的那个
 * 插件），排队私有状态只交回排队的那个插件。认领失败原样抛给提交方——**绝不静默回落主模型**。
 */
import { openSessionContext } from '@topos/core';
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
import type { ToposHost } from './host.js';
import { optionalString, optionalStringArray, requiredString } from './json-rpc.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import {
  publishedQueueOf,
  recordSessionClaim,
  releaseSessionClaim,
  sessionClaimantOf,
} from './plugin-session-control.js';
import { userTurnFrame } from './session-frames.js';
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
  if (host.pluginContributions === undefined) {
    return false;
  }
  // 认领者的会话状态挂在它的生命周期上；先确保用户作用域已经打开。
  await openHostPluginUserScope(host);
  const record = host.sessions.require(sessionId);
  const session = { sessionId, workspaceId: record.workspaceId };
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
    },
    await enabledPluginIdsOf(host),
  );
  if (result.kind === 'unclaimed') {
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
