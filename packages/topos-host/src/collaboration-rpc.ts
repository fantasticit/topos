import { applyWorkOperation, createWorkStore } from '@topos/plugin-work';

import {
  collaborationHistory,
  enrichSubagentParticipants,
  enrichTeamMemberParticipants,
  listCollaborationParticipants,
  sendUserCollaborationMessage,
  type CollaborationIntent,
} from './collaboration.js';
import { collaborationBrokerFor } from './collaboration-broker.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString, requiredText } from './json-rpc.js';
import { readSessionSummon } from './session-team.js';
import { teamSourceOf } from './team-source.js';
import { teamDisplayFor } from './team-rpc.js';

export const COLLABORATION_METHODS = [
  'collaboration.list',
  'collaboration.history',
  'collaboration.send',
] as const;

export async function handleCollaboration(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  const sessionId = requiredString(params, 'sessionId');
  if (method === 'collaboration.list') {
    const workEvents = workspace.process.storage.createEventStore(workspace.scope.paths.work);
    const work = createWorkStore({
      session: { sessionId, streamId: `session-${sessionId}`, store: workEvents },
      workspaceStore: workEvents,
      applyOperation: applyWorkOperation,
    });
    const broker = collaborationBrokerFor(host);
    const participants = enrichSubagentParticipants(
      await listCollaborationParticipants(workspace, sessionId),
      await work.load(),
    ).map((row) =>
      row.status === 'active' && !broker.available(row.participant.sessionId)
        ? { ...row, status: 'ended' as const }
        : row,
    );
    const summoned = await readSessionSummon(workspace, sessionId, host.env);
    if (summoned?.kind !== 'team') {
      return participants;
    }
    const config = await teamSourceOf(workspace).load(summoned.id);
    if (config === null) {
      return participants;
    }
    const display = await teamDisplayFor(workspace, config);
    return enrichTeamMemberParticipants(participants, sessionId, display.members);
  }
  if (method === 'collaboration.history') {
    return collaborationHistory(workspace, sessionId);
  }
  if (method === 'collaboration.send') {
    return sendUserCollaborationMessage({
      workspace,
      sessionId,
      targetSessionId: requiredString(params, 'targetSessionId'),
      body: nonBlankText(params, 'body'),
      intent: interventionIntentOf(requiredString(params, 'intent')),
      id: requiredString(params, 'messageId'),
      now: Date.now(),
      broker: collaborationBrokerFor(host),
    });
  }
  throw new HostError('UNKNOWN_METHOD', `未知方法 ${method}`);
}

function nonBlankText(params: Record<string, unknown>, field: string): string {
  const value = requiredText(params, field).trim();
  if (value === '') {
    throw new HostError('INVALID_PARAMS', '请输入要发送的内容。');
  }
  return value;
}

function interventionIntentOf(value: string): Exclude<CollaborationIntent, 'coordinate'> {
  if (
    value === 'adjust' ||
    value === 'context' ||
    value === 'progress' ||
    value === 'explain' ||
    value === 'redirect'
  ) {
    return value;
  }
  throw new HostError('INVALID_PARAMS', '请选择有效的干预类型。');
}
