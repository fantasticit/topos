import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount } from '@topos/ui-extension';

import { ContextUsagePopover } from './ContextUsagePopover.js';
import { loadContextUsage } from './context-usage.js';

export const mountUsage: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown): void => {
    const scope =
      typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
    const control = context.services.control;
    if (
      control === undefined ||
      typeof scope.sessionId !== 'string' ||
      typeof scope.workspaceId !== 'string'
    ) {
      root.render(null);
      return;
    }
    const { workspaceId, sessionId } = scope;
    root.render(
      <ContextUsagePopover load={() => loadContextUsage(control, workspaceId, sessionId)} />,
    );
  };
  update(input);
  return { update, dispose: () => root.unmount() };
};
