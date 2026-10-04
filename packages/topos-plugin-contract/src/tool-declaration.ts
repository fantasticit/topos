import { PluginManifestError, type PluginToolDeclaration } from './types.js';

const TOOL_KEYS = ['id', 'title', 'icon', 'presentation'] as const;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function stringOf(value: unknown, name: string): string {
  return typeof value === 'string' && value.trim() !== ''
    ? value
    : fail(`${name} 必须是非空字符串。`);
}

function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

function toolOf(value: unknown, index: number): PluginToolDeclaration {
  const name = `toposPlugin.declares.tools[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, TOOL_KEYS, name);
  const id = stringOf(raw.id, `${name}.id`);
  const presentationFields = [raw.title, raw.icon, raw.presentation];
  if (presentationFields.every((field) => field === undefined)) {
    return Object.freeze({ id });
  }
  if (presentationFields.some((field) => field === undefined)) {
    return fail(`${name} 的 title、icon、presentation 必须同时声明。`);
  }
  const icon = objectOf(raw.icon, `${name}.icon`);
  rejectUnknown(icon, ['kind', 'name'], `${name}.icon`);
  if (icon.kind !== 'symbol') {
    return fail(`${name}.icon.kind 必须是 symbol。`);
  }
  const presentation = objectOf(raw.presentation, `${name}.presentation`);
  rejectUnknown(presentation, ['kind', 'version', 'tone'], `${name}.presentation`);
  if (presentation.kind !== 'descriptor' || presentation.version !== 1) {
    return fail(`${name}.presentation 必须是 descriptor v1。`);
  }
  return Object.freeze({
    id,
    title: stringOf(raw.title, `${name}.title`),
    icon: Object.freeze({ kind: 'symbol', name: stringOf(icon.name, `${name}.icon.name`) }),
    presentation: Object.freeze({
      kind: 'descriptor',
      version: 1,
      tone: stringOf(presentation.tone, `${name}.presentation.tone`),
    }),
  });
}

export function parseToolDeclarations(value: unknown): readonly PluginToolDeclaration[] {
  if (!Array.isArray(value)) {
    return fail('toposPlugin.declares.tools 必须是数组。');
  }
  const tools = value.map(toolOf);
  if (new Set(tools.map((tool) => tool.id)).size !== tools.length) {
    return fail('toposPlugin.declares.tools 的 id 不得重复。');
  }
  return Object.freeze(tools);
}
