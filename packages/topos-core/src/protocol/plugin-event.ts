/**
 * 插件事件的命名空间（G1/U1）。
 *
 * 线上类型的完整写法是 `plugin.<pluginKey>.<local>`，唯一的生成与解析出口是
 * `@topos/plugin-contract` 的 `pluginEventType` / `parsePluginEventType`——插件键是插件 id
 * 的规范 base64url 编码，可逆、无碰撞。core 不依赖那个包，也不解释插件键：这里只给
 * 前缀常量与一个**形状**判据，让平台代码回答"这是不是插件命名空间里的事件"而不必认识
 * 任何一个具体插件。键是否为规范编码由 contract 的解析裁决。
 */
export const PLUGIN_EVENT_PREFIX = 'plugin.';

/** `plugin.` 前缀之后恰好两个非空、不含点号的段。 */
export function isPluginEventType(type: string): boolean {
  if (!type.startsWith(PLUGIN_EVENT_PREFIX)) {
    return false;
  }
  const segments = type.slice(PLUGIN_EVENT_PREFIX.length).split('.');
  return segments.length === 2 && segments.every((segment) => segment.length > 0);
}
