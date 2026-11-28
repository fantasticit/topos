import path from 'node:path';
import { openSessionLog } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import { sessionIdentityOf, type PluginSessionPresentation } from '@topos/plugin-contract';
import type { ToposHost } from './host.js';

const queues = new WeakMap<object, Map<string, Promise<void>>>();
const keyOf = (sessions: string, id: string) => path.join(sessions, id, 'presentation.json');

export async function storedSessionPresentation(host: ToposHost, workspaceId: string, id: string) {
  const workspace = await host.workspaceOf(workspaceId);
  const raw = await host.process.docs.read(keyOf(workspace.scope.paths.sessions, id));
  if (!raw) {
    return undefined;
  }
  return JSON.parse(raw) as { owner: string; presentation: PluginSessionPresentation };
}

export async function claimSessionOwnership(
  host: ToposHost,
  owner: string,
  workspaceId: string,
  sessionId: string,
) {
  const workspace = await host.workspaceOf(workspaceId);
  const key = path.join(workspace.scope.paths.sessions, sessionId, 'presentation-owner.json');
  const current = await host.process.docs.read(key);
  if (current !== null && JSON.parse(current).owner !== owner) {
    throw new ControlError('SESSION_OWNER_MISMATCH', '会话归属不符，访问已拒绝。');
  }
  await host.process.docs.write(key, JSON.stringify({ owner }));
}

/** 以已认证来源保存归属；停用来源后仍保留列表隔离，不恢复为普通任务。 */
export async function initializeSession(
  host: ToposHost,
  owner: string | undefined,
  sessionId: string,
  workspaceId: string,
  input: { presentation: PluginSessionPresentation; greeting?: string | undefined },
) {
  if (!owner) {
    throw new ControlError('CAPABILITY_UNAVAILABLE', '当前宿主未提供会话身份能力。');
  }
  const entries = queues.get(host) ?? new Map<string, Promise<void>>();
  queues.set(host, entries);
  const initializing = (entries.get(sessionId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const session = host.sessions.get(sessionId);
      if (!session || session.workspaceId !== workspaceId || session.phase !== 'idle') {
        throw new ControlError('SESSION_UNAVAILABLE', '会话当前不可编辑，请停止运行后重试。');
      }
      const current = await storedSessionPresentation(host, workspaceId, sessionId);
      if (current && current.owner !== owner) {
        throw new ControlError('SESSION_OWNER_MISMATCH', '会话归属不符，访问已拒绝。');
      }
      const identity = sessionIdentityOf(input.presentation.identity);
      if (
        !identity ||
        (identity.settings && identity.settings.pluginId !== owner) ||
        (identity.messageAction && identity.messageAction.pluginId !== owner)
      ) {
        throw new ControlError('INVALID_PARAMS', '会话身份不完整，请重新打开。');
      }
      if (input.greeting && input.greeting.length > 16384) {
        throw new ControlError('INVALID_PARAMS', '开场消息过长，请缩减后重试。');
      }
      await claimSessionOwnership(host, owner, workspaceId, sessionId);
      const presentation: PluginSessionPresentation = {
        title: identity.name,
        identity,
        ...(input.presentation.hidden === true ? { hidden: true } : {}),
        reusable: false,
      };
      const workspace = await host.workspaceOf(workspaceId);
      const log = openSessionLog({ store: workspace.events, sessionId });
      await host.process.docs.write(
        keyOf(workspace.scope.paths.sessions, sessionId),
        JSON.stringify({ owner, presentation }),
      );
      let records = await log.records();
      const hasMessage = records.some(
        (record) =>
          record.value.type === 'user.message' || record.value.type === 'assistant.message',
      );
      if (input.greeting?.trim() && !hasMessage) {
        await log.append([{ type: 'assistant.message', text: input.greeting, at: Date.now() }]);
        records = await log.records();
      }
      // 静态消息没有运行帧；首轮运行前的日志必须进入历史前缀。
      if (session.lastSeq === 0) {
        host.sessions.setHistoryBoundary(sessionId, records.at(-1)?.seq ?? 0);
      }
      host.broadcast({
        type: 'session',
        session: { ...session, title: identity.name, presentation },
      });
    });
  entries.set(sessionId, initializing);
  try {
    await initializing;
  } finally {
    if (entries.get(sessionId) === initializing) {
      entries.delete(sessionId);
    }
  }
}
