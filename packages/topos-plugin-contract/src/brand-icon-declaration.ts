import { METRIC_KEY_GRAMMAR } from './metric-declaration.js';
import { PluginManifestError, type PluginBrandIconDeclaration } from './types.js';

/** 单枚图像（含暗色档）的字符数上限：清单随目录整份发给界面，图标必须是小图。 */
export const BRAND_ICON_BYTES_LIMIT = 16_384;

const DECLARATION_KEYS = ['id', 'src', 'darkSrc'] as const;
const NAME = 'toposPlugin.declares.brandIcons';
/** 只认内嵌图像：外链会向外部服务器泄露访问信息。 */
const INLINE_IMAGE = /^data:image\/(?:png|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/u;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function imageOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || !INLINE_IMAGE.test(value)) {
    return fail(`${name} 必须是 png / webp / svg 的 base64 内嵌图像（data URI）。`);
  }
  if (value.length > BRAND_ICON_BYTES_LIMIT) {
    return fail(`${name} 不得超过 ${String(BRAND_ICON_BYTES_LIMIT)} 个字符。`);
  }
  return value;
}

function declarationOf(value: unknown, index: number): PluginBrandIconDeclaration {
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
  return Object.freeze({
    id: raw.id,
    src: imageOf(raw.src, `${name}.src`),
    ...(raw.darkSrc === undefined ? {} : { darkSrc: imageOf(raw.darkSrc, `${name}.darkSrc`) }),
  });
}

/**
 * 解析插件声明的品牌图标（协议 1.9）。平台只按 `id` 取图、不解释它；同一份清单内 `id` 不得重复。
 */
export function parseBrandIconDeclarations(value: unknown): readonly PluginBrandIconDeclaration[] {
  if (!Array.isArray(value)) {
    return fail(`${NAME} 必须是数组。`);
  }
  const declarations = value.map((item, index) => declarationOf(item, index));
  if (new Set(declarations.map(({ id }) => id)).size !== declarations.length) {
    return fail(`${NAME} 的 id 不得重复。`);
  }
  return Object.freeze(declarations);
}
