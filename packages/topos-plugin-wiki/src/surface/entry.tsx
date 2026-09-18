import { useMemo } from 'react';
import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';
import { WIKI_SURFACE } from '../browser.js';
import { createWikiService } from './data/wiki-service.js';
import { WikiRoute } from './ui/WikiPane.js';
function WikiSurface({ active, context }: SurfaceProps) {
  const service = useMemo(() => createWikiService(context.bridge), [context.bridge]);
  if (
    !active ||
    !context.capabilities.some((item) => item.id === WIKI_SURFACE.capabilityId && item.enabled)
  ) {
    return null;
  }
  return (
    <WikiRoute
      service={service}
      workspaceId={context.workspaceId}
      workspaces={context.workspaces}
      onWorkspace={context.onWorkspace}
      onCompose={context.onCompose}
    />
  );
}
export const wikiSurface: SurfaceDefinition = {
  ...WIKI_SURFACE,
  Component: WikiSurface,
};
