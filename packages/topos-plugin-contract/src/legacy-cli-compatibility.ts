import { PluginManifestError, type PluginLegacyCliCompatibilityDeclaration } from './types.js';

const KEYS = ['id', 'version', 'command', 'triggerOptions', 'removeIn'] as const;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function stringOf(value: unknown, name: string): string {
  return typeof value === 'string' && value.trim() !== ''
    ? value
    : fail(`${name} 必须是非空字符串。`);
}

function stringArrayOf(value: unknown, name: string): readonly string[] {
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  const items = value.map((item) => stringOf(item, name));
  if (new Set(items).size !== items.length) {
    return fail(`${name} 不得重复。`);
  }
  return Object.freeze(items);
}

function declarationOf(value: unknown, name: string): PluginLegacyCliCompatibilityDeclaration {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((key) => !(KEYS as readonly string[]).includes(key));
  if (unknown.length > 0) {
    return fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
  if (raw.version !== 1) {
    return fail(`${name}.version 只接受 1。`);
  }
  const command = stringOf(raw.command, `${name}.command`);
  if (!/^[a-z][a-z0-9-]*$/u.test(command)) {
    return fail(`${name}.command 必须是稳定的顶层命令名。`);
  }
  const triggerOptions = stringArrayOf(raw.triggerOptions, `${name}.triggerOptions`);
  if (
    triggerOptions.length === 0 ||
    triggerOptions.some((option) => !/^--[a-z][a-z0-9-]*$/u.test(option))
  ) {
    return fail(`${name}.triggerOptions 必须包含至少一个完整长选项名。`);
  }
  const removeIn = stringOf(raw.removeIn, `${name}.removeIn`);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(removeIn)) {
    return fail(`${name}.removeIn 必须是稳定语义版本。`);
  }
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    version: 1,
    command,
    triggerOptions,
    removeIn,
  });
}

export function parseLegacyCliCompatibilities(
  value: unknown,
): readonly PluginLegacyCliCompatibilityDeclaration[] {
  const name = 'toposPlugin.declares.legacyCliCompatibilities';
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  const declarations = value.map((item, index) => declarationOf(item, `${name}[${index}]`));
  const ids = declarations.map((declaration) => declaration.id);
  if (new Set(ids).size !== ids.length) {
    return fail(`${name} 的 id 不得重复。`);
  }
  return Object.freeze(declarations);
}
