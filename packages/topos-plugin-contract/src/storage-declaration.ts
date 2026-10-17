import { PluginManifestError, type PluginStorageDeclaration } from './types.js';

/** 一个插件最多登记几处数据落点。 */
export const STORAGE_DECLARATION_LIMIT = 4;

/** 用途名词短语的字数上限；平台负责把它拼进句子，所以这里只收名词。 */
export const STORAGE_PURPOSE_LIMIT = 16;

/**
 * 数据目录名的形状。**与核心 `scope/home.ts` 的 `DATA_DIR_NAME_PATTERN` 是同一条**
 * （核心不依赖本包，本包也不依赖核心），两份由验收包逐字比对。
 */
export const STORAGE_DATA_DIR_GRAMMAR = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/u;

const SCOPES = ['user', 'workspace'] as const;
const DECLARATION_KEYS = ['scope', 'purpose', 'dataDir'] as const;
const NAME = 'toposPlugin.declares.storage';
const NOT_A_NOUN_PHRASE = /[\p{P}\p{S}\s]/u;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function declarationOf(value: unknown, index: number): PluginStorageDeclaration {
  const name = `${NAME}[${String(index)}]`;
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
  if (typeof raw.scope !== 'string' || !(SCOPES as readonly string[]).includes(raw.scope)) {
    return fail(`${name}.scope 只能是 ${SCOPES.join(' 或 ')}。`);
  }
  if (
    typeof raw.purpose !== 'string' ||
    raw.purpose === '' ||
    raw.purpose.length > STORAGE_PURPOSE_LIMIT ||
    NOT_A_NOUN_PHRASE.test(raw.purpose)
  ) {
    return fail(
      `${name}.purpose 必须是 1–${String(STORAGE_PURPOSE_LIMIT)} 个字符的名词短语，不含标点与空白，不得是句子。`,
    );
  }
  if (
    raw.dataDir !== undefined &&
    (typeof raw.dataDir !== 'string' || !STORAGE_DATA_DIR_GRAMMAR.test(raw.dataDir))
  ) {
    return fail(`${name}.dataDir 必须是小写字母数字与连字符组成的目录名。`);
  }
  return Object.freeze({
    scope: raw.scope as PluginStorageDeclaration['scope'],
    purpose: raw.purpose,
    ...(raw.dataDir === undefined ? {} : { dataDir: raw.dataDir as string }),
  });
}

/**
 * 解析插件登记的数据落点：插件在用户数据根下存了什么、一个名词怎么称呼它。平台只把用途拼进
 * 「受保护目录」的拒绝回执；`dataDir` 只是声明，不与运行期 `dataDir()` 对账（已知口子）。
 */
export function parseStorageDeclarations(value: unknown): readonly PluginStorageDeclaration[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  if (value.length > STORAGE_DECLARATION_LIMIT) {
    return fail(`${NAME} 至多 ${String(STORAGE_DECLARATION_LIMIT)} 项。`);
  }
  const declarations = value.map(declarationOf);
  if (new Set(declarations.map(({ purpose }) => purpose)).size !== declarations.length) {
    return fail(`${NAME} 的 purpose 不得重复。`);
  }
  return Object.freeze(declarations);
}
