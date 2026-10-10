import { useMemo } from 'react';
import { TEAM_SUMMON_PROVIDER } from '../browser.js';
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
  const teamEnabled = context.capabilities.some(
    (item) => item.id === AGENT_COLLABORATION_SURFACE.capabilityId && item.enabled,
  );
  const externalEnabled = context.capabilities.some(
    (item) => item.id === 'external-agent' && item.enabled,
  );
  if (!active || (!teamEnabled && !externalEnabled)) {
    return null;
  }
  return (
    <CollaborationPane
      service={service}
      teamEnabled={teamEnabled}
      externalEnabled={externalEnabled}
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
        .filter((item) => item.kind === 'group')
        .map((item) => ({
          id: item.id,
          members: item.members.map((member) => item.people?.[member]?.expert ?? member),
          source: item.provider === TEAM_SUMMON_PROVIDER ? 'team-md' : 'package',
          ...(item.avatar === undefined ? {} : { avatar: { id: item.id, path: item.avatar } }),
          ...(item.removable === true ? { removable: true as const } : {}),
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
        }))}
      {...(context.onPickFolder === undefined ? {} : { onPickFolder: context.onPickFolder })}
      {...(context.externalAgentsSlot === undefined
        ? {}
        : { externalAgents: context.externalAgentsSlot })}
      {...(context.agentCatalogSlot === undefined
        ? {}
        : { agentCatalog: context.agentCatalogSlot })}
      {...(context.teamCatalogSlot === undefined ? {} : { teamCatalog: context.teamCatalogSlot })}
      {...(context.agentRuntimes === undefined ? {} : { runtimes: context.agentRuntimes })}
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
