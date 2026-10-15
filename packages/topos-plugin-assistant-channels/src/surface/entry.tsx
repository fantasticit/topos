import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';

import { ASSISTANT_CHANNEL_OVERLAY_SURFACE, ASSISTANT_CHANNEL_CONFIG_SURFACE } from '../browser.js';

function IsolatedSurface(_props: SurfaceProps): null {
  return null;
}

export const assistantChannelRouteSurface: SurfaceDefinition = {
  ...ASSISTANT_CHANNEL_CONFIG_SURFACE,
  Component: IsolatedSurface,
};

export const assistantChannelOverlaySurface: SurfaceDefinition = {
  ...ASSISTANT_CHANNEL_OVERLAY_SURFACE,
  Component: IsolatedSurface,
};
