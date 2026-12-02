import type { PluginSessionPresentation } from '@topos/plugin-contract';
import { personaIdentityOf } from './session-persona.js';

/** 只保存本机界面偏好；身份对话与普通会话互不覆盖，不保存会话或用户数据。 */
export type InspectorKind = 'standard' | 'identity';
const KEY = 'topos.inspector-visibility.v1';
export function readInspectorVisibility(kind: InspectorKind): boolean | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    return typeof value[kind] === 'boolean' ? value[kind] : undefined;
  } catch {
    return undefined;
  }
}
export function writeInspectorVisibility(kind: InspectorKind, visible: boolean): void {
  try {
    const standard = readInspectorVisibility('standard');
    const identity = readInspectorVisibility('identity');
    localStorage.setItem(KEY, JSON.stringify({ standard, identity, [kind]: visible }));
  } catch {
    // 本机存储不可用时仍允许操作当前窗口。
  }
}

export function inspectorKindOf(
  session:
    | { presentation?: Pick<PluginSessionPresentation, 'identity' | 'executor'> | undefined }
    | undefined,
): InspectorKind {
  return personaIdentityOf(session?.presentation) ? 'identity' : 'standard';
}
