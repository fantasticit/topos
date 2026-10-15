import type { ToolExtension } from '@topos/core';
import { calendarFor, calendarTools, requireCalendar, type CalendarOwner } from './control.js';
export function calendarToolExtension(options?: {
  owner: CalendarOwner;
  enabled: () => Promise<boolean>;
}): ToolExtension {
  return ({ run }) => {
    const workspace = run?.session.workspace;
    const resolved =
      options ??
      (workspace === undefined
        ? undefined
        : {
            owner: { process: workspace.process, userId: workspace.userId },
            enabled: async () => true,
          });
    if (resolved === undefined) {
      return [];
    }
    return calendarTools(calendarFor(resolved.owner)).map((tool) => ({
      ...tool,
      async execute(input, context) {
        try {
          await requireCalendar(resolved.enabled);
        } catch {
          return { ok: false, output: '日历插件已停用。请在插件页启用后重试。' };
        }
        return tool.execute(input, context);
      },
    }));
  };
}
