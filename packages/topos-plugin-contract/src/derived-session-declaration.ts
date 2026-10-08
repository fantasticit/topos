import { PluginManifestError, type PluginDerivedSessionDeclaration } from './types.js';

/**
 * 派生会话记号的文法。**与核心协议子模块的 `DERIVED_SESSION_MARK_PATTERN` 是同一条**
 * （核心不依赖本包，本包也不依赖核心），两份由验收包逐字比对；理由见核心
 * `protocol/derived-session.ts` 的文件头。
 */
export const DERIVED_SESSION_MARK_GRAMMAR = /^[a-z]{3,16}$/;

const DECLARATION_KEYS = ['mark', 'attested'] as const;
const NAME = 'toposPlugin.declares.derivedSessions';

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function declarationOf(value: unknown, index: number): PluginDerivedSessionDeclaration {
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
  if (typeof raw.mark !== 'string' || !DERIVED_SESSION_MARK_GRAMMAR.test(raw.mark)) {
    return fail(`${name}.mark 必须是 3–16 个小写字母。`);
  }
  if (raw.attested !== undefined && typeof raw.attested !== 'boolean') {
    return fail(`${name}.attested 必须是布尔值。`);
  }
  return Object.freeze({ mark: raw.mark, attested: raw.attested === true });
}

/** 解析插件登记的派生会话记号；同一份 manifest 内记号不得重复。 */
export function parseDerivedSessionDeclarations(
  value: unknown,
): readonly PluginDerivedSessionDeclaration[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  const declarations = value.map(declarationOf);
  if (new Set(declarations.map(({ mark }) => mark)).size !== declarations.length) {
    return fail(`${NAME} 的 mark 不得重复。`);
  }
  return Object.freeze(declarations);
}
