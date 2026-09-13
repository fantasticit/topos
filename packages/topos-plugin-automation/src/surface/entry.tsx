import { useMemo, useState } from 'react';
import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';
import { listedSkills } from '@topos/ui/features/skill-catalog/model/launchpad-asset.js';
import { AUTOMATION_SURFACE } from '../browser.js';
import { createAutomationService } from './data/automation-service.js';
import { useAutomation } from './application/use-automation.js';
import { emptyAutomation } from './model/automation-view.js';
import { AutomationPane } from './ui/AutomationPane.js';
const CHAT_CREATE_PROMPT =
  '请通过对话帮我创建一个定时任务。先通过问答逐项确认任务名称、任务内容、运行周期、工作区和权限，再调用定时任务工具保存；不要在信息不完整时自行猜测。';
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
      editor={{
        ...context,
        skills: listedSkills(context.assets),
        onChatCreate: () => context.onCompose(CHAT_CREATE_PROMPT),
      }}
    />
  );
}
export const automationSurface: SurfaceDefinition = {
  ...AUTOMATION_SURFACE,
  Component: AutomationSurface,
};
