import { isDeepStrictEqual } from 'node:util';
import { asRecord, requiredString } from './json-rpc.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { readTaskPreferences, saveTaskPreferences } from './task-preferences.js';
import { listBuiltinTools, saveBuiltinTool } from './builtin-tools.js';
import { readRestartReadiness } from './restart-readiness.js';
import { readDesktopConfig, writeDesktopConfig } from './desktop-config.js';
import { desktopBehaviorOf } from './desktop-behavior.js';
import { migrateDesktopShortcuts, validShortcutSet } from './desktop-shortcuts.js';
import { PRIVACY_METHODS, handleDesktopPrivacy } from './desktop-privacy-rpc.js';
import { listAppearanceThemePacks } from './appearance-theme-packs-rpc.js';

export const PREFERENCE_METHODS = [
  ...PRIVACY_METHODS,
  'desktop.background.read',
  'desktop.task-preferences.read',
  'desktop.task-preferences.save',
  'desktop.restart.readiness',
  'desktop.behavior.read',
  'desktop.behavior.save',
  'desktop.shortcuts.migrate',
  'security.tools.list',
  'security.tools.save',
] as const;
export async function handlePreferenceControl(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if ((PRIVACY_METHODS as readonly string[]).includes(method)) {
    return handleDesktopPrivacy(host, method, params);
  }
  if (method === 'desktop.background.read') {
    return listAppearanceThemePacks(host, 'appearance.background');
  }
  if (method === 'desktop.task-preferences.read') {
    return readTaskPreferences(host);
  }
  if (method === 'desktop.restart.readiness') {
    return readRestartReadiness(host);
  }
  if (method === 'desktop.behavior.read') {
    return desktopBehaviorOf(
      readDesktopConfig(host.process.home) as unknown as Record<string, unknown>,
    );
  }
  if (method === 'desktop.shortcuts.migrate') {
    return migrateDesktopShortcuts(host.process.home, params.bindings);
  }
  if (method === 'desktop.behavior.save') {
    const patch = asRecord(params.patch, 'patch');
    const parsed = desktopBehaviorOf(patch);
    if (
      !isDeepStrictEqual(parsed, patch) ||
      (parsed.shortcuts !== undefined && !validShortcutSet(parsed.shortcuts.bindings))
    ) {
      throw new HostError('INVALID_PARAMS', '通用偏好格式无效。请重新打开设置后重试。');
    }
    writeDesktopConfig(host.process.home, parsed);
    return parsed;
  }
  const revision = params.expectedRevision;
  if (method === 'desktop.task-preferences.save') {
    if (!Number.isSafeInteger(revision)) {
      throw new HostError('INVALID_PARAMS', '偏好版本无效。请重新读取设置后重试。');
    }
    return saveTaskPreferences(host, revision as number, asRecord(params.patch, 'patch'));
  }
  const workspaceId = requiredString(params, 'workspaceId');
  if (method === 'security.tools.list') {
    return listBuiltinTools(host, workspaceId);
  }
  if (method !== 'security.tools.save') {
    throw new HostError('METHOD_NOT_FOUND', '该设置操作不可用。请更新应用后重试。');
  }
  const scope = params.scope;
  if (
    (scope !== 'user' && scope !== 'workspace') ||
    !Number.isSafeInteger(revision) ||
    (params.enabled !== null && typeof params.enabled !== 'boolean')
  ) {
    throw new HostError('INVALID_PARAMS', '工具偏好参数无效。请重新读取当前作用范围后重试。');
  }
  return saveBuiltinTool(
    host,
    workspaceId,
    scope,
    revision as number,
    requiredString(params, 'key'),
    params.enabled as boolean | null,
  );
}
