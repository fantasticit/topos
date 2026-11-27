export const VOICE_INPUT_SURFACE = Object.freeze({
  id: 'voice-input-settings',
  capabilityId: 'voice-input',
  title: '语音输入',
  icon: 'microphone',
  slot: 'settings' as const,
  layout: 'page' as const,
  settingsPlacement: 'pane' as const,
  settingsGroup: 'preferences' as const,
  description: '输入就绪状态、识别语言与快捷操作',
});
