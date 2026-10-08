/**
 * 设置弹窗「记忆」那一格的界面定义（C2-7，design §23.11 方案 A）。与清单 `declares.surfaces`
 * 那一行同一个 id；运行时激活时按它注册 surface 贡献，缺了这一条插件会被判为声明未兑现。
 */
export const MEMORY_SETTINGS_SURFACE = Object.freeze({
  id: 'memory-settings',
  capabilityId: 'memory',
  slot: 'settings' as const,
  layout: 'panel' as const,
  title: '记忆',
  icon: 'brain',
});
