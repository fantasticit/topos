/** 浏览器可用的定时任务入口声明，由桌面宿主按能力状态装配。 */
export const AUTOMATION_SURFACE = {
  id: 'automation',
  capabilityId: 'automation',
  title: '自动化',
  icon: 'timer',
} as const;

export const AUTOMATION_DIAGNOSTICS_SURFACE = {
  id: 'automation-diagnostics',
  capabilityId: 'automation',
  title: '定时任务诊断',
  icon: 'first-aid-kit',
} as const;

/** 常驻的失败通知投递面：不画任何东西，只经平台通知原语发系统通知。 */
export const AUTOMATION_FAILURE_NOTICES_SURFACE = {
  id: 'automation-failure-notices',
  capabilityId: 'automation',
  title: '自动化',
  icon: 'timer',
} as const;

export const AUTOMATION_SETTINGS_SURFACE = {
  id: 'automation-settings',
  capabilityId: 'automation',
  title: '自动化设置',
  icon: 'timer',
} as const;
