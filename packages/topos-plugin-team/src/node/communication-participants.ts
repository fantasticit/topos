import { listSessionIds, openSessionLog, type WorkspaceContext } from '@topos/core';
import { childSessionIdOf } from '@topos/plugin-subagent';
import {
  collaborationParticipantStatusOf,
  type CollaborationParticipantView,
} from '@topos/plugin-subagent/node';
import { memberSessionIdOf } from '../member.js';
import { teamDisplayOf, type TeamMemberDisplay } from '../display.js';
import type { TeamSource } from '../types.js';
import { teamSelectionOf } from './selection.js';

export function memberParticipantOf(
  sessionId: string,
  parentSessionId: string,
): Extract<CollaborationParticipantView['participant'], { kind: 'member' }> | undefined {
  const prefix = memberSessionIdOf(parentSessionId, '', '').slice(0, -1);
  if (!sessionId.startsWith(prefix)) {
    return undefined;
  }
  const id = sessionId.slice(prefix.length);
  if (
    id === '' ||
    id.includes(childSessionIdOf('', '')) ||
    id.includes(memberSessionIdOf('', '', '').slice(0, -1))
  ) {
    return undefined;
  }
  return { kind: 'member', id, sessionId };
}

export function enrichTeamMemberParticipants(
  participants: readonly CollaborationParticipantView[],
  parentSessionId: string,
  members: readonly TeamMemberDisplay[],
): readonly CollaborationParticipantView[] {
  return participants.map((row) => {
    if (row.participant.kind !== 'member') {
      return row;
    }
    const member = members.find((candidate) =>
      row.participant.sessionId.startsWith(memberSessionIdOf(parentSessionId, candidate.name, '')),
    );
    return member === undefined
      ? row
      : {
          ...row,
          participant: {
            ...row.participant,
            id: member.name,
            expert: member.expert,
            displayName: member.displayName,
          },
        };
  });
}

export async function teamCommunicationParticipants(
  workspace: WorkspaceContext,
  parentSessionId: string,
  source: TeamSource,
  environment: Readonly<Record<string, string | undefined>> = {},
): Promise<readonly CollaborationParticipantView[]> {
  const rows: CollaborationParticipantView[] = [];
  for (const sessionId of await listSessionIds(workspace)) {
    const participant = memberParticipantOf(sessionId, parentSessionId);
    if (participant === undefined) {
      continue;
    }
    const records = await openSessionLog({ store: workspace.events, sessionId }).records();
    rows.push({ participant, status: collaborationParticipantStatusOf(records) });
  }
  const selection = await teamSelectionOf(workspace, parentSessionId, environment);
  const config = selection === undefined ? null : await source.load(selection.id);
  return config === null
    ? rows
    : enrichTeamMemberParticipants(rows, parentSessionId, teamDisplayOf(config).members);
}
