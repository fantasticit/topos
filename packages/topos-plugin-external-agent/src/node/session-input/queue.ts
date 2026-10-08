/**
 * **固定引擎会话的待发队列在外部任务自己的账本上**，跨进程、跨重启存在；平台只在本插件
 * 认领了这条会话、且发布着队列快照时，把 `session.queue.*` 转到这里。
 */
import type {
  PluginSessionQueueAction,
  PluginSessionQueueContext,
  PluginSessionQueueParams,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import { readExternalBinding } from '../../session-binding.js';
import type { ExternalSessionInputContext } from './context.js';
import { prepareExternalInputReferences } from './input-references.js';

async function prepareQueueEdit(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  sourceText: string,
  context: PluginSessionQueueContext,
): Promise<{ readonly text: string; readonly sourceText: string }> {
  const owner = await host.runtime().openSession(session.workspaceId, session.sessionId);
  const prepared = await prepareExternalInputReferences(owner, sourceText, {
    userId: host.userId,
    files: host.files,
    transformInput: (text) => context.transformInput(text),
  });
  return { text: prepared.deliveredText, sourceText };
}

export async function actOnExternalQueue(
  host: ExternalSessionInputContext,
  session: PluginSessionRef,
  action: PluginSessionQueueAction,
  params: PluginSessionQueueParams,
  context: PluginSessionQueueContext,
): Promise<unknown> {
  const binding = await readExternalBinding(host.docs, session.sessionId, {
    userId: host.userId,
    workspaceId: session.workspaceId,
  });
  if (binding?.taskId === undefined) {
    return { ok: false, reason: 'not-found' };
  }
  const runtime = host.runtime();
  await runtime.ready;
  const plain = params.text === undefined ? {} : { text: params.text };
  const text =
    action === 'update' && params.text !== undefined
      ? await prepareQueueEdit(host, session, params.text, context)
      : plain;
  return runtime.changeQueue(binding.taskId, session.sessionId, action, {
    ...(params.id === undefined ? {} : { id: params.id }),
    ...(params.ids === undefined ? {} : { ids: params.ids }),
    ...text,
  });
}
