import { PluginManifestError, type PluginMetricDeclaration } from './types.js';

/**
 * 计量键的文法。**与核心 `session/sealed-facts.ts` 的 `EXTENSION_METRIC_KEY_PATTERN` 是同一条**
 * （核心不依赖本包，本包也不依赖核心），两份由验收包逐字比对。
 */
export const METRIC_KEY_GRAMMAR = /^[a-z][a-z0-9-]{0,31}$/;

/** 资料页上那张排行卡的标题上限。 */
export const METRIC_TITLE_LIMIT = 24;

const DECLARATION_KEYS = ['key', 'title'] as const;
const NAME = 'toposPlugin.declares.metrics';

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function declarationOf(value: unknown, index: number): PluginMetricDeclaration {
  const name = `${NAME}[${index}]`;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  const raw = value as Record<string, unknown>;
  const unknown = Object.keys(raw).filter(
    (key) => !(DECLARATION_KEYS as readonly string[]).includes(key),
  );
  if (unknown.length > 0) {
    return fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
  if (typeof raw.key !== 'string' || !METRIC_KEY_GRAMMAR.test(raw.key)) {
    return fail(`${name}.key 必须以小写字母开头、只含小写字母数字与连字符、至多 32 个字符。`);
  }
  if (
    typeof raw.title !== 'string' ||
    raw.title.trim() === '' ||
    raw.title.length > METRIC_TITLE_LIMIT
  ) {
    return fail(`${name}.title 必须是 1–${String(METRIC_TITLE_LIMIT)} 个字符的非空文本。`);
  }
  return Object.freeze({ key: raw.key, title: raw.title });
}

/**
 * 解析插件登记的计量（G5）。插件在自己的扩展事件上封存 `metric: { key, label? }`，平台按
 * (插件, 键) 计次数；这里登记的标题是资料页上那张排行卡的名字。同一份 manifest 内键不得重复。
 */
export function parseMetricDeclarations(value: unknown): readonly PluginMetricDeclaration[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  const declarations = value.map(declarationOf);
  if (new Set(declarations.map(({ key }) => key)).size !== declarations.length) {
    return fail(`${NAME} 的 key 不得重复。`);
  }
  return Object.freeze(declarations);
}
