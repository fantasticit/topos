export const APP_THEME_SURFACE = Object.freeze({
  id: 'appearance-settings',
  capabilityId: 'app-theme',
  slot: 'settings' as const,
  layout: 'panel' as const,
  title: '外观',
  icon: 'palette',
  settingsPlacement: 'pane' as const,
  settingsGroup: 'preferences' as const,
  settingsOrder: 20,
  description: '主题、壁纸、字体与动效',
});
