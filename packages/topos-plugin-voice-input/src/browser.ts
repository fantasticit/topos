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

export const VOICE_TRANSCRIPTION_SURFACE = Object.freeze({
  id: 'voice-transcription',
  capabilityId: 'voice-input',
  title: '语音输入',
  icon: 'microphone',
  slot: 'composer-addon' as const,
  layout: 'popover' as const,
  description: '选择音频文件，转写后审阅并插入当前草稿',
});
