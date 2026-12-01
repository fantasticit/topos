import type { PluginSessionExecutor, PluginSessionIdentity } from './types.js';
import { recordOf, smallJsonObjectOf } from './surface-parse-utils.js';
const named = (value: unknown): value is string =>
  typeof value === 'string' && Boolean(value.trim()) && value.length <= 160;
function validAvatar(value: unknown) {
  return (
    value === undefined ||
    (typeof value === 'string' &&
      value.length <= 131072 &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/u.test(value))
  );
}
function settingsOf(value: unknown) {
  if (value === undefined) {
    return undefined;
  }
  const row = recordOf(value);
  const input = row ? smallJsonObjectOf(row.input) : null;
  if (!row || !input || !named(row.pluginId) || !named(row.surfaceId) || !named(row.title)) {
    return null;
  }
  return { pluginId: row.pluginId, surfaceId: row.surfaceId, title: row.title, input };
}
function messageActionOf(value: unknown) {
  if (value === undefined) {
    return undefined;
  }
  const row = recordOf(value);
  const input = row ? smallJsonObjectOf(row.input) : null;
  if (
    !row ||
    !input ||
    !named(row.pluginId) ||
    !named(row.method) ||
    !/^[a-z][a-z0-9.-]{0,127}$/u.test(row.method) ||
    !named(row.title)
  ) {
    return null;
  }
  return { pluginId: row.pluginId, method: row.method, title: row.title, input };
}
/** 身份只携带可展示资源和公开目标，不接受任意 URL 或脚本。 */
export function sessionIdentityOf(value: unknown): PluginSessionIdentity | undefined {
  const row = recordOf(value);
  if (!row || !named(row.name) || !validAvatar(row.avatar)) {
    return undefined;
  }
  const settings = settingsOf(row.settings);
  const messageAction = messageActionOf(row.messageAction);
  if (settings === null || messageAction === null) {
    return undefined;
  }
  return {
    name: row.name,
    ...(typeof row.avatar === 'string' ? { avatar: row.avatar } : {}),
    ...(settings ? { settings } : {}),
    ...(messageAction ? { messageAction } : {}),
  };
}

const brandSeed = (value: unknown): value is string =>
  typeof value === 'string' && value !== '' && value.length <= 128;

/** 执行者身份只收名字与不透明的品牌种子；多余字段不进入结果。 */
export function sessionExecutorOf(value: unknown): PluginSessionExecutor | undefined {
  const row = recordOf(value);
  if (!row || !named(row.name) || (row.brand !== undefined && !brandSeed(row.brand))) {
    return undefined;
  }
  return { name: row.name, ...(brandSeed(row.brand) ? { brand: row.brand } : {}) };
}
