import { METRIC_KEY_GRAMMAR } from './metric-declaration.js';
import { PluginManifestError, type PluginFileSourceDeclaration } from './types.js';

/** 来源标题上限：命令面板分组标题与筛选胶囊都放得下的长度。 */
export const FILE_SOURCE_TITLE_LIMIT = 24;

const DECLARATION_KEYS = [
  'id',
  'title',
  'list',
  'read',
  'originalDownload',
  'thumbnail',
  'explain',
  'reveal',
  'surface',
] as const;
const OPTIONAL_METHODS = ['thumbnail', 'explain', 'reveal'] as const;
const NAME = 'toposPlugin.declares.fileSources';

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function methodOf(
  raw: Record<string, unknown>,
  field: 'list' | 'read' | (typeof OPTIONAL_METHODS)[number],
  name: string,
  controls: readonly string[],
): string {
  const value = raw[field];
  if (typeof value !== 'string' || !controls.includes(value)) {
    return fail(`${name}.${field} 必须是本插件 declares.controls 中声明过的方法名。`);
  }
  return value;
}

function declarationOf(
  value: unknown,
  index: number,
  controls: readonly string[],
  routeSurfaces: readonly string[],
): PluginFileSourceDeclaration {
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
  if (
    typeof raw.title !== 'string' ||
    raw.title.trim() === '' ||
    raw.title.length > FILE_SOURCE_TITLE_LIMIT
  ) {
    return fail(`${name}.title 必须是 1–${String(FILE_SOURCE_TITLE_LIMIT)} 个字符的非空文本。`);
  }
  if (
    raw.surface !== undefined &&
    (typeof raw.surface !== 'string' || !routeSurfaces.includes(raw.surface))
  ) {
    return fail(`${name}.surface 必须是本插件 declares.surfaces 中声明过的 route 槽界面。`);
  }
  if (raw.originalDownload !== undefined && typeof raw.originalDownload !== 'boolean') {
    return fail(`${name}.originalDownload 必须是布尔值。`);
  }
  return Object.freeze({
    id: raw.id,
    ...(raw.surface === undefined ? {} : { surface: raw.surface }),
    title: raw.title,
    list: methodOf(raw, 'list', name, controls),
    read: methodOf(raw, 'read', name, controls),
    ...(raw.originalDownload === true ? { originalDownload: true } : {}),
    ...Object.fromEntries(
      OPTIONAL_METHODS.filter((field) => raw[field] !== undefined).map((field) => [
        field,
        methodOf(raw, field, name, controls),
      ]),
    ),
  });
}

/**
 * 解析插件登记的通用文件来源（U15，design §23.19）。平台只认一个标题与五个方法名：
 * 列举 / 取内容必填，缩略图 / 说明不可用原因 / 在文件管理器中定位可缺省；都经本插件自己的 control，且必须是本插件已声明的方法——一份来源
 * 不能借别家插件的 control 取内容。同一份 manifest 内 `id` 不得重复。
 */
export function parseFileSourceDeclarations(
  value: unknown,
  controls: readonly string[],
  routeSurfaces: readonly string[] = [],
): readonly PluginFileSourceDeclaration[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  const declarations = value.map((item, index) =>
    declarationOf(item, index, controls, routeSurfaces),
  );
  if (new Set(declarations.map(({ id }) => id)).size !== declarations.length) {
    return fail(`${NAME} 的 id 不得重复。`);
  }
  return Object.freeze(declarations);
}
