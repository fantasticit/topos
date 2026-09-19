import { useMemo } from 'react';
import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';

import { AGENT_COLLABORATION_SURFACE } from '../browser.js';
import { CollaborationPane } from './CollaborationPane.js';
import { createCollaborationService } from './service.js';

function descriptionOf(item: {
  readonly displayDescription?: string | undefined;
  readonly description?: string | undefined;
}): string | undefined {
  return item.displayDescription ?? item.description;
}

export function agentIdentitiesOf(cards: SurfaceProps['context']['summons']) {
  const identities = new Map<string, string>();
  for (const card of cards) {
    if (card.kind === 'expert' && card.lead !== '') {
      identities.set(card.lead, card.displayName ?? card.lead);
    }
    for (const member of card.members) {
      const person = card.people?.[member];
      identities.set(person?.expert ?? member, person?.displayName ?? member);
    }
  }
  return [...identities].map(([id, displayName]) => ({ id, displayName }));
}

function AgentCollaborationSurface({ active, context }: SurfaceProps) {
  const service = useMemo(() => createCollaborationService(context.bridge), [context.bridge]);
  if (
    !active ||
    !context.capabilities.some(
      (item) => item.id === AGENT_COLLABORATION_SURFACE.capabilityId && item.enabled,
    )
  ) {
    return null;
  }
  return (
    <CollaborationPane
      service={service}
      workspaceId={context.workspaceId}
      workspaces={context.workspaces}
      onWorkspace={context.onWorkspace}
      experts={context.summons
        .filter((item) => item.kind === 'expert')
        .map((item) => ({
          id: item.lead === '' ? item.id : item.lead,
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
        }))}
      agentIdentities={agentIdentitiesOf(context.summons)}
      teams={context.summons
        .filter((item) => item.kind === 'team')
        .map((item) => ({
          id: item.id,
          members: item.members.map((member) => item.people?.[member]?.expert ?? member),
          source: item.source,
          ...(item.avatar === undefined ? {} : { avatar: { id: item.id, path: item.avatar } }),
          ...(item.removable === true ? { removable: true as const } : {}),
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
        }))}
      referenceFiles={context.referenceFiles ?? []}
      referenceFilesHint={context.referenceFilesHint}
      composerSendShortcut={context.composerSendShortcut}
      onOpenFiles={context.onOpenReferenceFiles}
      onSettings={context.onManagePlugins}
      {...(context.onPickFolder === undefined ? {} : { onPickFolder: context.onPickFolder })}
      sessions={context.sessions ?? []}
      currentSessionId={context.currentSessionId}
      onOpenSession={context.onOpenSession}
      {...(context.onSubmitCollaboration === undefined
        ? {}
        : { onSummonTask: context.onSubmitCollaboration })}
    />
  );
}

export const agentCollaborationSurface: SurfaceDefinition = {
  ...AGENT_COLLABORATION_SURFACE,
  Component: AgentCollaborationSurface,
};
