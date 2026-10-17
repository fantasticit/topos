import { PluginManifestError } from './types.js';

/** 一个插件最多登记几个内部词。 */
export const INTERNAL_TERMS_LIMIT = 8;

/** 单个内部词的字数上限。 */
export const INTERNAL_TERM_LENGTH_LIMIT = 12;

const NAME = 'toposPlugin.declares.internalTerms';
const PUNCTUATION = /[\p{P}\p{S}\n\r\t]/u;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function termOf(value: unknown, index: number): string {
  const name = `${NAME}[${String(index)}]`;
  if (
    typeof value !== 'string' ||
    value === '' ||
    value !== value.trim() ||
    value.length > INTERNAL_TERM_LENGTH_LIMIT ||
    PUNCTUATION.test(value)
  ) {
    return fail(
      `${name} 必须是 1–${String(INTERNAL_TERM_LENGTH_LIMIT)} 个字符的词，不含标点，首尾无空白。`,
    );
  }
  return value;
}

/**
 * 解析插件登记的内部词：本插件的内部写法（术语表里「不要写」那一列），平台据此告诉模型
 * 不要把它们端给用户。自报的；漏报只会退回既有行为。
 */
export function parseInternalTermsDeclarations(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  if (value.length > INTERNAL_TERMS_LIMIT) {
    return fail(`${NAME} 至多 ${String(INTERNAL_TERMS_LIMIT)} 项。`);
  }
  const terms = value.map(termOf);
  if (new Set(terms).size !== terms.length) {
    return fail(`${NAME} 不得重复。`);
  }
  return Object.freeze(terms);
}
