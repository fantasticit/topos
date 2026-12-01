export interface TaskIslandPreferences {
  enabled: boolean;
  position: 'top' | 'bottom-right';
  display: 'main' | { id: string };
}
export const defaultTaskIslandPreferences: TaskIslandPreferences = {
  enabled: false,
  position: 'top',
  display: 'main',
};
function displayOf(value: unknown): value is TaskIslandPreferences['display'] {
  if (value === 'main') {
    return true;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const id = (value as { id?: unknown }).id;
  return typeof id === 'string' && id.length < 256;
}
/** 读取与保存共用同一入口；非法回执不能覆盖已知合法偏好。 */
export function taskIslandPreferencesOf(value: unknown): TaskIslandPreferences {
  const input = value as Partial<TaskIslandPreferences> | null | undefined;
  const validPosition = input?.position === 'top' || input?.position === 'bottom-right';
  if (typeof input?.enabled !== 'boolean' || !validPosition || !displayOf(input?.display)) {
    throw new Error('浮窗设置无效。请重新选择位置后保存。');
  }
  return {
    enabled: input.enabled,
    position: input.position!,
    display: input.display!,
  };
}
