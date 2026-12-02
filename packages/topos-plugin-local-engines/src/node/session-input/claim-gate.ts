/**
 * **认领之前的两道闸**（按轮执行）。
 *
 * 1. 这一句归不归本插件：点了本插件引擎行的一句归；没点的只在**旧的整会话持有会话**里归（日志里
 *    的归属事实是本插件、且有模型优先绑定）。按轮执行的会话里没点引擎的一句交回平台，由主模型答。
 * 2. 会话此刻忙不忙：平台相位不是空闲、或平台队列里还压着话时交平台排队（`queued`），放行时再问。
 *    本插件不再用自己的任务队列接后来的话，两套队列不混用。
 */
import { sessionHolderOf } from '@topos/core';
import type { PluginSessionInputContext, PluginSessionRef } from '@topos/plugin-node-api';

import { EXTERNAL_AGENT_PLUGIN_ID } from '../../session-events.js';
import { readExternalBinding } from '../../session-binding.js';
import type { ExternalSessionInputContext } from './context.js';

/** 旧的整会话持有会话：先看绑定（便宜），有模型优先绑定才去读日志里的归属事实。 */
export async function heldByThisPlugin(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
): Promise<boolean> {
  const binding = await readExternalBinding(host.docs, session.sessionId, {
    userId: host.userId,
    workspaceId: session.workspaceId,
  });
  if (binding?.engineModel === undefined) {
    return false;
  }
  const runtime = host.runtime();
  await runtime.ready;
  const owner = await runtime.openSession(session.workspaceId, session.sessionId);
  return sessionHolderOf(await owner.log.records()) === EXTERNAL_AGENT_PLUGIN_ID;
}

export function sessionBusy(context: PluginSessionInputContext): boolean {
  return !context.fromQueue && (context.backlog || BUSY.has(context.phase));
}

const BUSY: ReadonlySet<PluginSessionInputContext['phase']> = new Set([
  'running',
  'queued',
  'needs-input',
]);
