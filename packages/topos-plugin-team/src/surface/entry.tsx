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
          id: item.id,
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
        }))}
      teams={context.summons
        .filter((item) => item.kind === 'team')
        .map((item) => ({
          id: item.id,
          members: item.members,
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
        }))}
      referenceFiles={context.referenceFiles ?? []}
      referenceFilesHint={context.referenceFilesHint}
      onOpenFiles={context.onOpenReferenceFiles}
      {...(context.onSummonTask === undefined ? {} : { onSummonTask: context.onSummonTask })}
    />
  );
}

export const agentCollaborationSurface: SurfaceDefinition = {
  ...AGENT_COLLABORATION_SURFACE,
  Component: AgentCollaborationSurface,
};
