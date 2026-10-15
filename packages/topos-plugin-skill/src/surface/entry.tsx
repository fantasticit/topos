import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';

import { SKILL_SURFACE } from '../browser.js';

function SkillSurface(_props: SurfaceProps): null {
  return null;
}

export const skillSurface: SurfaceDefinition = {
  ...SKILL_SURFACE,
  Component: SkillSurface,
};
