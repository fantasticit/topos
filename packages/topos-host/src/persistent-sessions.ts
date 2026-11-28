import path from 'node:path';
import { listSessionIds, openSessionLog } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginSessionPresentation } from '@topos/plugin-contract';
import type { ToposHost } from './host.js';
import { archivedSessionKey, clearSessionArchived } from './archived-sessions.js';
import { serializeSessionOperation } from './session-operation-gate.js';
import { storedSessionPresentation } from './session-initialization.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';

/** 隐藏且不可复用的身份会话由贡献方持续维护，普通任务归档不得终止它。 */
export function persistentPresentation(presentation?: PluginSessionPresentation): boolean {
  return Boolean(presentation?.identity && presentation.hidden && presentation.reusable === false);
}
export async function isPersistentSession(host: ToposHost, workspaceId: string, sessionId: string) {
  const presented = await withPluginSessionPresentation(host, {
    workspaceId,
    sessionId,
    phase: 'idle',
  });
  return persistentPresentation(presented.presentation);
}

/** 仅认证所有者可恢复自己的持续会话；不把其他来源或普通任务解除归档。 */
async function restoreOwnedSessionOnce(
  host: ToposHost,
  owner: string,
  sessionId: string,
  workspaceId: string,
): Promise<boolean> {
  const live = host.sessions.get(sessionId);
  if (live && live.workspaceId !== workspaceId) {
    throw new ControlError('SESSION_SCOPE_MISMATCH', '会话归属与当前工作区不一致。');
  }
  const workspace = await host.workspaceOf(workspaceId);
  if (!(await listSessionIds(workspace)).includes(sessionId)) {
    return false;
  }
  const stored = await storedSessionPresentation(host, workspaceId, sessionId);
  // 旧数据尚未保存展示时仍需核对创建时的所有者，禁止抢占普通任务。
  const rawOwner = await host.process.docs.read(
    path.join(workspace.scope.paths.sessions, sessionId, 'presentation-owner.json'),
  );
  const claimedOwner = stored?.owner ?? (rawOwner ? JSON.parse(rawOwner).owner : undefined);
  if (claimedOwner !== owner) {
    throw new ControlError('SESSION_OWNER_MISMATCH', '会话归属不符，访问已拒绝。');
  }
  if (!(await isPersistentSession(host, workspaceId, sessionId))) {
    throw new ControlError(
      'SESSION_NOT_PERSISTENT',
      '该会话不支持自动恢复，请从已归档任务中恢复。',
    );
  }
  if (!live) {
    await host.createSession(sessionId, workspaceId);
  }
  await clearSessionArchived(workspace, sessionId, async () => {
    const marker = await host.process.docs.read(archivedSessionKey(workspace, sessionId));
    const log = openSessionLog({ store: workspace.events, sessionId });
    const recorded = (await log.records()).some(
      ({ value }) =>
        value.type === 'extension' &&
        value.extType === 'topos.session.restored' &&
        value.payload.archiveMarker === marker,
    );
    if (!recorded) {
      await log.append([
        {
          type: 'extension',
          extType: 'topos.session.restored',
          at: Date.now(),
          payload: { owner, archiveMarker: marker },
          modelProjection: { version: 1, kind: 'none' },
          uiPresentation: { version: 1, kind: 'none' },
        },
      ]);
    }
  });
  return true;
}

export function restoreOwnedSession(
  host: ToposHost,
  owner: string,
  sessionId: string,
  workspaceId: string,
): Promise<boolean> {
  return serializeSessionOperation(host, sessionId, () =>
    restoreOwnedSessionOnce(host, owner, sessionId, workspaceId),
  );
}

export async function assertSessionArchivable(
  host: ToposHost,
  workspaceId: string | null | undefined,
  sessionId: string,
): Promise<void> {
  if (workspaceId && (await isPersistentSession(host, workspaceId, sessionId))) {
    throw new ControlError('SESSION_PERSISTENT', '持续对话无法归档，请在所属功能中管理。');
  }
}
