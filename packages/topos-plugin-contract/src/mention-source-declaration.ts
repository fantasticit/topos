import { METRIC_KEY_GRAMMAR } from './metric-declaration.js';
import { PluginManifestError, type PluginMentionSourceDeclaration } from './types.js';

/** 节标题上限：与文件来源同一档，`@` 列表的节标题放得下。 */
export const MENTION_SOURCE_TITLE_LIMIT = 24;
/** 占位提示上限：嵌进输入框占位句「@ 引用<提示>或文件」仍是一行。 */
export const MENTION_SOURCE_HINT_LIMIT = 12;

const DECLARATION_KEYS = [
  'id',
  'title',
  'hint',
  'list',
  'insert',
  'trigger',
  'mentionKind',
  'placement',
  'imageRead',
] as const;
const NAME = 'toposPlugin.declares.mentionSources';

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function boundedText(value: unknown, limit: number, name: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > limit) {
    return fail(`${name} 必须是 1–${String(limit)} 个字符的非空文本。`);
  }
  return value;
}

function slashFieldsOf(raw: Record<string, unknown>, name: string) {
  if (raw.trigger === undefined) {
    if (raw.mentionKind !== undefined || raw.placement !== undefined) {
      return fail(`${name}.mentionKind 与 placement 只供 slash 来源使用。`);
    }
    return {};
  }
  if (raw.trigger !== 'slash') {
    return fail(`${name}.trigger 只认 slash。`);
  }
  if (typeof raw.mentionKind !== 'string' || !/^[a-z][a-z0-9-]*$/u.test(raw.mentionKind)) {
    return fail(`${name}.mentionKind 必须是合法的引用种类。`);
  }
  if (raw.hint !== undefined || raw.insert !== undefined) {
    return fail(`${name} 的 slash 来源不能设置 @ 专用字段。`);
  }
  if (raw.placement !== undefined && raw.placement !== 'leading') {
    return fail(`${name}.placement 只认 leading。`);
  }
  return {
    trigger: 'slash' as const,
    mentionKind: raw.mentionKind,
    ...(raw.placement === 'leading' ? { placement: 'leading' as const } : {}),
  };
}

function declarationOf(
  value: unknown,
  index: number,
  controls: readonly string[],
): PluginMentionSourceDeclaration {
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
  if (typeof raw.id !== 'string' || !METRIC_KEY_GRAMMAR.test(raw.id)) {
    return fail(`${name}.id 必须以小写字母开头、只含小写字母数字与连字符、至多 32 个字符。`);
  }
  if (typeof raw.list !== 'string' || !controls.includes(raw.list)) {
    return fail(`${name}.list 必须是本插件 declares.controls 中声明过的方法名。`);
  }
  if (raw.insert !== undefined && raw.insert !== 'recipient') {
    return fail(`${name}.insert 只认 recipient。`);
  }
  if (
    raw.imageRead !== undefined &&
    (typeof raw.imageRead !== 'string' || !controls.includes(raw.imageRead))
  ) {
    return fail(`${name}.imageRead 必须是本插件声明过的 control。`);
  }
  return Object.freeze({
    id: raw.id,
    title: boundedText(raw.title, MENTION_SOURCE_TITLE_LIMIT, `${name}.title`),
    ...(raw.hint === undefined
      ? {}
      : { hint: boundedText(raw.hint, MENTION_SOURCE_HINT_LIMIT, `${name}.hint`) }),
    list: raw.list,
    ...slashFieldsOf(raw, name),
    ...(typeof raw.imageRead === 'string' ? { imageRead: raw.imageRead } : {}),
    ...(raw.insert === 'recipient' ? { insert: 'recipient' as const } : {}),
  });
}

/**
 * 解析插件登记的通用输入框候选来源（design §23.22）。平台只认一个节标题、一个可选的占位提示与
 * 一个列举方法——经本插件自己的 control 取候选，且必须是本插件已声明的方法：一份来源不能借别家
 * 插件的 control 列出东西。同一份 manifest 内 `id` 不得重复。
 */
export function parseMentionSourceDeclarations(
  value: unknown,
  controls: readonly string[],
): readonly PluginMentionSourceDeclaration[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  const declarations = value.map((item, index) => declarationOf(item, index, controls));
  if (new Set(declarations.map(({ id }) => id)).size !== declarations.length) {
    return fail(`${NAME} 的 id 不得重复。`);
  }
  return Object.freeze(declarations);
}
