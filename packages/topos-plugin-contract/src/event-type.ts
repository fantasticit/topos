import { pluginIdOf, pluginKeyOf } from './identity.js';

/**
 * 插件事件线上类型的前缀。core 的 `@topos/core/protocol` 有一份同值的
 * `PLUGIN_EVENT_PREFIX`（core 不依赖本包，故各持一份字面量）；两份一致由验收包断言。
 */
export const PLUGIN_EVENT_TYPE_PREFIX = 'plugin.';

/** local 段：小写字母、数字与连字符，1–48 个字符；不含 `.`，于是整串按 `.` 恰好切成三段。 */
const LOCAL_SEGMENT = /^[a-z0-9-]{1,48}$/u;

export type PluginEventType = `plugin.${string}.${string}`;

export interface ParsedPluginEventType {
  readonly pluginId: string;
  readonly pluginKey: string;
  readonly local: string;
}

/**
 * 插件事件类型的**唯一生成出口**：`plugin.<pluginKeyOf(pluginId)>.<local>`。
 *
 * 插件键是插件 id 的规范 base64url 编码（`p_` 前缀），因此可逆、无碰撞；
 * 不要用下划线化之类的写法——`a-b` 与 `a_b` 会撞成同一个键，也就无法反解 owner。
 *
 * @throws TypeError 插件 id 为空，或 local 段不满足 `[a-z0-9-]{1,48}`。
 */
export function pluginEventType(pluginId: string, local: string): PluginEventType {
  if (!LOCAL_SEGMENT.test(local)) {
    throw new TypeError(
      `插件事件的本地名 ${JSON.stringify(local)} 非法：只允许小写字母、数字与连字符，长度 1–48。`,
    );
  }
  return `${PLUGIN_EVENT_TYPE_PREFIX}${pluginKeyOf(pluginId)}.${local}`;
}

/**
 * `pluginEventType` 的逆变换。不是规范形的一律返回 `undefined`：前缀不对、段数不对、
 * 插件键不是规范编码（否则两个线上类型会指向同一个 owner）、local 段非法。
 */
export function parsePluginEventType(type: string): ParsedPluginEventType | undefined {
  if (!type.startsWith(PLUGIN_EVENT_TYPE_PREFIX)) {
    return undefined;
  }
  const segments = type.slice(PLUGIN_EVENT_TYPE_PREFIX.length).split('.');
  if (segments.length !== 2) {
    return undefined;
  }
  const [pluginKey = '', local = ''] = segments;
  if (!LOCAL_SEGMENT.test(local)) {
    return undefined;
  }
  let pluginId: string;
  try {
    pluginId = pluginIdOf(pluginKey);
  } catch {
    return undefined;
  }
  return Object.freeze({ pluginId, pluginKey, local });
}
