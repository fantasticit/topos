export const SETTINGS_SURFACE = Object.freeze({
  id: 'local-inference-settings',
  description: '管理本机模型服务、模型文件与运行状态。',
  capabilityId: 'local-inference',
  slot: 'settings' as const,
  layout: 'panel' as const,
  title: '本机模型服务管理',
  icon: 'cube',
});
