/**
 * 插件界面请求打开操作系统设置里的某一页（只许固定几页，界面传不进任意系统协议或命令）。
 * 平台在打不开时拒绝，界面据此收起对应按钮、只留文字指引。
 */
export const SYSTEM_SETTINGS_SECTIONS = ['microphone'] as const;
export type SystemSettingsSection = (typeof SYSTEM_SETTINGS_SECTIONS)[number];

export interface SystemSettingsRequest {
  readonly capability: 'system.openSettings';
  readonly input: { readonly section: SystemSettingsSection };
}

export function parseSystemSettingsRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SystemSettingsRequest | null {
  if (capability !== 'system.openSettings') {
    return null;
  }
  const keys = Object.keys(input);
  const section = input.section;
  return keys.length === 1 &&
    keys[0] === 'section' &&
    (SYSTEM_SETTINGS_SECTIONS as readonly unknown[]).includes(section)
    ? { capability, input: { section: section as SystemSettingsSection } }
    : null;
}
