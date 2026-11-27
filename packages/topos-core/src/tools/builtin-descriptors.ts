import type { Tool } from './types.js';
import { BACKGROUND_TOOL_NAMES } from './background-tools.js';

export interface BuiltinToolDescriptor {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly configurable: boolean;
}
const identities = new WeakSet<Tool>();

/** 仅由默认工具工厂登记对象身份，扩展工具不能因同名而被管理开关裁剪。 */
export function registerBuiltinTools(tools: readonly Tool[]): readonly Tool[] {
  for (const tool of tools) {
    identities.add(tool);
  }
  return Object.freeze(tools);
}
export function describeBuiltinTools(tools: readonly Tool[]): readonly BuiltinToolDescriptor[] {
  return tools
    .filter((tool) => identities.has(tool))
    .map((tool) => ({
      key: tool.name,
      title: tool.uiPresentation?.title ?? tool.name,
      description: tool.description,
      configurable: !(BACKGROUND_TOOL_NAMES as readonly string[]).includes(tool.name),
    }));
}
export function filterBuiltinTools(
  tools: readonly Tool[],
  disabled: ReadonlySet<string>,
): readonly Tool[] {
  const blocked = new Set(disabled);
  if (disabled.has('Bash') || disabled.has('PowerShell')) {
    for (const name of BACKGROUND_TOOL_NAMES) {
      blocked.add(name);
    }
  }
  return tools.filter((tool) => !identities.has(tool) || !blocked.has(tool.name));
}
