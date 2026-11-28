/** 浏览器可用的定时任务入口声明，由桌面宿主按能力状态装配。 */
export const AUTOMATION_SURFACE = {
  id: 'automation',
  capabilityId: 'automation',
  title: '自动化',
  icon: 'calendar-clock',
} as const;

export const AUTOMATION_DIAGNOSTICS_SURFACE = {
  id: 'automation-diagnostics',
  capabilityId: 'automation',
  title: '定时任务诊断',
  icon: 'first-aid-kit',
} as const;

export const AUTOMATION_SETTINGS_SURFACE = {
  id: 'automation-settings',
  capabilityId: 'automation',
  title: '自动化设置',
  icon: 'calendar-clock',
} as const;
