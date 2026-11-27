export const SETTINGS_SURFACE = Object.freeze({
  id: 'history-import-settings',
  description: '从其他工具导入任务历史，预览后确认写入。',
  capabilityId: 'history-import',
  slot: 'settings' as const,
  layout: 'panel' as const,
  title: '其他工具历史',
  icon: 'download',
});
