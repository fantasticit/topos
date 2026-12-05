/**
 * **按引擎记住用户上一次主动选的权限档**（本机界面偏好，与快捷键、检查器显隐同一做法）。
 *
 * 键是插件公开声明的会话引擎身份（贡献插件 × 引擎标识），平台不认识任何具体插件。
 * 「完全放行」不记、不带入：那一档只能由用户在菜单里当场确认得来；选了它时保留上一次的受限档。
 */
import { SESSION_ENGINE_PERMISSIONS, type SessionEnginePermission } from '@topos/plugin-contract';

import { ENGINE_PERMISSION_UNRESTRICTED } from '@/features/conversation/model/composer/engine-permission.js';

const KEY = 'topos.engine-permission.v1';

function keyOf(owner: string, engineId: string): string {
  return JSON.stringify([owner, engineId]);
}

function readAll(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function rememberable(value: unknown): value is SessionEnginePermission {
  return (
    (SESSION_ENGINE_PERMISSIONS as readonly unknown[]).includes(value) &&
    value !== ENGINE_PERMISSION_UNRESTRICTED
  );
}

export function readEnginePermission(
  owner: string,
  engineId: string,
): SessionEnginePermission | undefined {
  const value = readAll()[keyOf(owner, engineId)];
  return rememberable(value) ? value : undefined;
}

export function writeEnginePermission(
  owner: string,
  engineId: string,
  level: SessionEnginePermission,
): void {
  if (!rememberable(level)) {
    return;
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [keyOf(owner, engineId)]: level }));
  } catch {
    // 本机存储不可用时，本次选择仍在当前会话生效，只是不跨会话记住。
  }
}
