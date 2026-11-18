import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { Empty } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { CALENDAR_SURFACE } from '../browser.js';
import { calendarNavigation } from './model/navigation.js';
import { saveCalendarView, savedCalendarView } from './model/view-state.js';
import { CalendarPage, type CalendarViewState } from './ui/CalendarPage.js';
function CalendarSurface({
  active,
  context,
}: SurfaceProps & {
  context: SurfaceProps['context'] & { onManagePlugins?: (() => void) | undefined };
}) {
  const target = useSyncExternalStore(calendarNavigation.subscribe, calendarNavigation.snapshot);
  const view = useRef<CalendarViewState | undefined>(savedCalendarView());
  const rememberView = useCallback((next: CalendarViewState) => {
    view.current = next;
    saveCalendarView(next);
  }, []);
  if (target !== undefined && calendarNavigation.claim(target)) {
    view.current = { day: target.day, mode: 'day', filter: 'all' };
  }
  if (!active) {
    return null;
  }
  if (
    !context.capabilities.some((one) => one.id === CALENDAR_SURFACE.capabilityId && one.enabled)
  ) {
    return (
      <section role="status">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="日历已停用，已有事项已保留。">
          {context.onManagePlugins === undefined ? null : (
            <Button onClick={context.onManagePlugins}>前往插件页</Button>
          )}
        </Empty>
      </section>
    );
  }
  return (
    <CalendarPage
      key={target?.sequence ?? 0}
      bridge={context.bridge}
      workspaces={context.workspaces}
      onCompose={context.onCompose}
      initialView={view.current}
      onViewChange={rememberView}
    />
  );
}
export const calendarSurface: SurfaceDefinition = {
  ...CALENDAR_SURFACE,
  Component: CalendarSurface,
};
