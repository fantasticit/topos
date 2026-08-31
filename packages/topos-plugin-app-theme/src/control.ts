import type { PluginControlContext } from '@topos/core';
import type { AppearanceSettings } from './config.js';
import { pickThemeExtras } from './schema.js';
import { readUserSkins, removeUserSkin, writeUserSkin, type StoredSkin } from './store.js';

export const APP_THEME_CONTROL_METHODS = [
  'skin-list',
  'skin-save',
  'skin-remove',
  'appearance-read',
  'appearance-write',
] as const;

export class AppThemeControlError extends Error {
  readonly rpcCode = -32602;
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppThemeControlError';
  }
}

function stringOf(params: Readonly<Record<string, unknown>>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppThemeControlError('INVALID_PARAMS', `${key} 必须是非空字符串。`);
  }
  return value;
}

function skinOf(params: Readonly<Record<string, unknown>>): StoredSkin {
  const raw = params.colors;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new AppThemeControlError('INVALID_PARAMS', 'colors 必须是对象。');
  }
  const colors = raw as Readonly<Record<string, unknown>>;
  return {
    schemaVersion: 1,
    id: stringOf(params, 'id'),
    name: stringOf(params, 'name'),
    origin: 'user',
    appearance: params.appearance === 'dark' ? 'dark' : 'light',
    hero: params.hero === undefined || params.hero === null ? null : stringOf(params, 'hero'),
    colors: {
      accent: stringOf(colors, 'accent'),
      secondary: stringOf(colors, 'secondary'),
      surface: stringOf(colors, 'surface'),
      text: stringOf(colors, 'text'),
    },
    ...pickThemeExtras(params),
  };
}

export function runAppThemeControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): unknown {
  if (method === 'appearance-read' || method === 'appearance-write') {
    return appearanceControl(context, method, params);
  }
  if (method === 'skin-list') {
    return readUserSkins(context.process.home);
  }
  if (method === 'skin-save') {
    return writeUserSkin(context.process.home, skinOf(params));
  }
  if (method === 'skin-remove') {
    return removeUserSkin(context.process.home, stringOf(params, 'id'));
  }
  throw new AppThemeControlError('UNKNOWN_METHOD', `未知方法 ${method}。`);
}

interface ConfigurationAdapter {
  configuration(namespace: string): Promise<Readonly<Record<string, unknown>> | undefined>;
  updateConfiguration(namespace: string, patch: Readonly<Record<string, unknown>>): Promise<void>;
}

function configurationAdapter(context: PluginControlContext): ConfigurationAdapter {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('configuration' in raw) ||
    typeof raw.configuration !== 'function' ||
    !('updateConfiguration' in raw) ||
    typeof raw.updateConfiguration !== 'function'
  ) {
    throw new AppThemeControlError(
      'PLUGIN_ADAPTER_MISSING',
      '当前宿主未提供配置服务。请重启后台服务后重试。',
    );
  }
  return raw as ConfigurationAdapter;
}

function appearancePatch(params: Readonly<Record<string, unknown>>): AppearanceSettings {
  const scheme = params.scheme === 'light' || params.scheme === 'dark' ? params.scheme : undefined;
  return {
    ...(scheme === undefined ? {} : { scheme }),
    ...(params.font === undefined ? {} : { font: stringOf(params, 'font') }),
    ...(typeof params.typeSize === 'number' && Number.isFinite(params.typeSize)
      ? { typeSize: params.typeSize }
      : {}),
    ...(params.skinId === undefined ? {} : { skinId: stringOf(params, 'skinId') }),
  };
}

async function appearanceControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<AppearanceSettings> {
  const adapter = configurationAdapter(context);
  const desktop = await adapter.configuration('desktop');
  const raw = desktop?.appearance;
  const current =
    typeof raw === 'object' && raw !== null
      ? appearancePatch(raw as Readonly<Record<string, unknown>>)
      : {};
  if (method === 'appearance-read') {
    return current;
  }
  const appearance = { ...current, ...appearancePatch(params) };
  await adapter.updateConfiguration('desktop', { appearance });
  return appearance;
}
