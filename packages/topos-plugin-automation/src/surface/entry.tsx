import { AutomationLocalConfiguration } from './ui/AutomationLocalConfiguration.js';
import { useMemo, useState } from 'react';
import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';
import { listedSkills } from './model/skill-assets.js';
import { AUTOMATION_SURFACE } from '../browser.js';
import { createAutomationService } from './data/automation-service.js';
import { useAutomation } from './application/use-automation.js';
import { emptyAutomation } from './model/automation-view.js';
import { AutomationPane } from './ui/AutomationPane.js';
import { AUTOMATION_CHAT_CREATE_PROMPT } from './chat-create-prompt.js';
import { hostConnectorPortOf } from './standalone-context.js';
function AutomationSurface({ active, context }: SurfaceProps) {
  const service = useMemo(() => createAutomationService(context.bridge), [context.bridge]);
  const [snapshot, setSnapshot] = useState(emptyAutomation);
  const connectors = useMemo(
    () => (context.bridge === undefined ? undefined : hostConnectorPortOf(context.bridge)),
    [context.bridge],
  );
  const port = useAutomation(service, active, snapshot, setSnapshot, context.capabilities);
  if (!active) {
    return null;
  }
  return (
    <AutomationPane
      automation={port}
      executionBridge={context.bridge}
      configuration={
        context.bridge === undefined ? undefined : (
          <AutomationLocalConfiguration
            bridge={context.bridge}
            workspaces={context.workspaces}
            tasks={port.tasks}
            onRefresh={() => port.onRefresh?.()}
          />
        )
      }
      /*
       * 「允许锁屏运行」原样从平台上下文接过来。**宿主给不出写入口时这一格只读**，
       * 而不是整条不摆——"现在是开是关"本身就是用户要知道的事。
       */
      keepAwake={{
        enabled: context.keepAwake ?? false,
        ...(context.onSaveKeepAwake === undefined ? {} : { onChange: context.onSaveKeepAwake }),
      }}
      editor={{
        ...context,
        sessions: context.sessions,
        connectors,
        skills: listedSkills(context.assets),
        onManageSkills: () => undefined,
        onChatCreate: () => context.onCompose(AUTOMATION_CHAT_CREATE_PROMPT),
      }}
    />
  );
}
export const automationSurface: SurfaceDefinition = {
  ...AUTOMATION_SURFACE,
  Component: AutomationSurface,
};
