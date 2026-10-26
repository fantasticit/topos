export const CALENDAR_PLUGIN_ID = '@topos/plugin-calendar';
export const CALENDAR_CAPABILITY_ID = 'personal-calendar';
export const CALENDAR_LIST_TOOL_NAME = 'calendar_list';
export const CALENDAR_SAVE_TOOL_NAME = 'calendar_save';
export const CALENDAR_REMOVE_TOOL_NAME = 'calendar_remove';
export const CALENDAR_SURFACE = {
  id: 'personal-calendar',
  capabilityId: CALENDAR_CAPABILITY_ID,
  title: '日历',
  icon: 'calendar-clock',
} as const;
export type { CalendarItem } from './types.js';
