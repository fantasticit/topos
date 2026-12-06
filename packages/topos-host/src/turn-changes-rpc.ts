/**
 * 本轮改动卡的控制面（U07）：列出有改动的轮次、取一轮的改前改后、撤销与重新应用。
 *
 * 工作区根由宿主自己定（会话所在工作区），界面只说得出「哪条会话的哪一轮」。
 */
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';
import { requireTaskWorkspace } from './task-metadata.js';
import { listTurnChanges } from './turn-changes/store.js';
import { moveTurnChange, readTurnChangeView } from './turn-changes/turn-revert.js';

async function scopeOf(host: ToposHost, params: Record<string, unknown>) {
  const ref = {
    workspaceId: requiredString(params, 'workspaceId'),
    sessionId: requiredString(params, 'sessionId'),
  };
  return { workspace: await requireTaskWorkspace(host, ref), sessionId: ref.sessionId };
}

export const turnChangeMethods = {
  'session.changes.list': async (host: ToposHost, params: Record<string, unknown>) => {
    const { workspace, sessionId } = await scopeOf(host, params);
    return { turns: await listTurnChanges(workspace, sessionId) };
  },
  'session.changes.get': async (host: ToposHost, params: Record<string, unknown>) => {
    const { workspace, sessionId } = await scopeOf(host, params);
    return readTurnChangeView(workspace, sessionId, requiredString(params, 'runId'));
  },
  'session.changes.revert': async (host: ToposHost, params: Record<string, unknown>) => {
    const { workspace, sessionId } = await scopeOf(host, params);
    return moveTurnChange(workspace, sessionId, requiredString(params, 'runId'), 'reverted');
  },
  'session.changes.reapply': async (host: ToposHost, params: Record<string, unknown>) => {
    const { workspace, sessionId } = await scopeOf(host, params);
    return moveTurnChange(workspace, sessionId, requiredString(params, 'runId'), 'applied');
  },
};
