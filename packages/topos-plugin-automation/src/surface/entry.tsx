import { useMemo, useState } from 'react';
import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';
import { listedSkills } from '@topos/ui/features/skill-catalog/model/launchpad-asset.js';
import { AUTOMATION_SURFACE } from '../browser.js';
import { createAutomationService } from './data/automation-service.js';
import { useAutomation } from './application/use-automation.js';
import { emptyAutomation } from './model/automation-view.js';
import { AutomationPane } from './ui/AutomationPane.js';
function AutomationSurface({ active, context }: SurfaceProps) {
  const service = useMemo(() => createAutomationService(context.bridge), [context.bridge]);
  const [snapshot, setSnapshot] = useState(emptyAutomation);
  const port = useAutomation(service, active, snapshot, setSnapshot, context.capabilities);
  if (!active) {
    return null;
  }
  return (
    <AutomationPane
      automation={port}
      editor={{ ...context, skills: listedSkills(context.assets) }}
    />
  );
}
export const automationSurface: SurfaceDefinition = {
  ...AUTOMATION_SURFACE,
  Component: AutomationSurface,
};
