/** 宿主内置兼容 token，不是插件图标全集；插件通过呈现清单注册自己的几何数据。 */
export const AGENT_ICON_KEYS = [
  'bot',
  'eraser',
  'telescope',
  'list-tree',
  'clipboard-check',
  'shield-check',
  'pen-line',
  'file-text',
  'file-pen',
  'square-pen',
  'terminal',
  'file-search',
  'search',
  'puzzle',
  'list-checks',
  'notebook-pen',
  'database',
  'users-round',
  'messages-square',
  'workflow',
  'message-question',
  'plug',
  'wrench',
  'brain',
  'bug',
  'hammer',
  'compass',
  'package-check',
  'package-open',
  'package-search',
  'paperclip',
  'image',
  'hourglass',
  'user-round-plus',
  'download',
  'circle-stop',
  'palette',
  'paintbrush',
  'type',
] as const;

export type BuiltinAgentIconKey = (typeof AGENT_ICON_KEYS)[number];
export type AgentIconKey = BuiltinAgentIconKey | `${string}:${string}`;
export const FALLBACK_ICON: BuiltinAgentIconKey = 'puzzle';

export function isBuiltinAgentIconKey(value: unknown): value is BuiltinAgentIconKey {
  return typeof value === 'string' && (AGENT_ICON_KEYS as readonly string[]).includes(value);
}
