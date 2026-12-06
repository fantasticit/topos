import { modelError, record } from './model-management-values.js';

type FieldPath = readonly string[];
export interface LocalSourceFile {
  readonly id: string;
  readonly root: { readonly env?: string; readonly home: FieldPath; readonly suffix?: FieldPath };
  readonly name: string;
  /** `json` / `toml` 解析为结构化文档；`opaque` 只判有无，不解释内容。 */
  readonly format: 'json' | 'toml' | 'opaque';
  readonly maxBytes?: number;
}
interface SharedMapping {
  readonly file: string;
  readonly endpoint: readonly FieldPath[];
  readonly credential: readonly FieldPath[];
  readonly dynamic: readonly string[];
}
interface SummaryMapping extends SharedMapping {
  readonly kind: 'summary';
  readonly protocol: string;
  readonly models: readonly FieldPath[];
  /** 配置里没写端点时客户端自己用的地址。 */
  readonly defaultEndpoint?: string;
  /**
   * 与 `credential` 逐项对应：取自那个字段的凭据放哪个请求头（仅 Messages 形状）。
   * 同一客户端的不同字段放法不同，例如令牌走 `authorization`、密钥走 `x-api-key`。
   */
  readonly credentialHeaders?: readonly ('x-api-key' | 'authorization')[];
}
export interface EntriesMapping extends SharedMapping {
  readonly kind: 'entries';
  readonly entries: FieldPath;
  readonly maxEntries?: number;
  readonly protocol: { readonly path: FieldPath; readonly equals: string };
  readonly name: FieldPath;
  readonly models: FieldPath;
  readonly modelName: FieldPath;
  readonly auth?: {
    readonly file: string;
    readonly type: FieldPath;
    readonly equals: string;
    readonly key: FieldPath;
  };
}
export interface LocalModelSource {
  readonly id: string;
  readonly label: string;
  readonly files: readonly LocalSourceFile[];
  readonly mapping?: SummaryMapping | EntriesMapping;
}
function invalid(): never {
  return modelError('MODEL_IMPORT_DECLARATION_INVALID', '本机配置来源声明无效。');
}
function string(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !value || value.length > 256 || value.includes('\0')) {
    invalid();
  }
}
function fields(value: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(value).some((key) => !keys.includes(key))) {
    invalid();
  }
}
function path(value: unknown): void {
  if (!Array.isArray(value) || value.length > 16) {
    invalid();
  }
  for (const part of value) {
    string(part);
    if (['..', '.', '__proto__', 'prototype', 'constructor'].includes(part) || /[/\\]/.test(part)) {
      invalid();
    }
  }
}
function paths(value: unknown): void {
  if (!Array.isArray(value) || value.length > 16) {
    invalid();
  }
  value.forEach(path);
}
function limit(value: unknown, maximum: number): void {
  if (
    value !== undefined &&
    (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum)
  ) {
    invalid();
  }
}
function file(value: unknown): string {
  const item = record(value);
  fields(item, ['id', 'root', 'name', 'format', 'maxBytes']);
  string(item.id);
  path([item.id]);
  string(item.name);
  path([item.name]);
  limit(item.maxBytes, 4 * 1024 * 1024);
  if (!['json', 'toml', 'opaque'].includes(String(item.format))) {
    invalid();
  }
  const root = record(item.root);
  fields(root, ['env', 'home', 'suffix']);
  path(root.home);
  if (root.env !== undefined) {
    string(root.env);
  }
  if (root.suffix !== undefined) {
    path(root.suffix);
  }
  return item.id;
}
function credentialHeaders(value: unknown, credential: unknown[]): void {
  if (value === undefined) {
    return;
  }
  if (
    !Array.isArray(value) ||
    value.length !== credential.length ||
    value.some((one) => one !== 'x-api-key' && one !== 'authorization')
  ) {
    invalid();
  }
}
function mapping(value: unknown, ids: string[]): void {
  const item = record(value);
  fields(item, [
    'kind',
    'file',
    'endpoint',
    'credential',
    'dynamic',
    'protocol',
    'models',
    'entries',
    'name',
    'modelName',
    'auth',
    'maxEntries',
    'defaultEndpoint',
    'credentialHeaders',
  ]);
  if (!ids.includes(String(item.file))) {
    invalid();
  }
  paths(item.endpoint);
  paths(item.credential);
  if (!Array.isArray(item.dynamic) || item.dynamic.length > 16) {
    invalid();
  }
  item.dynamic.forEach(string);
  if (item.kind === 'summary') {
    string(item.protocol);
    paths(item.models);
    if (item.defaultEndpoint !== undefined) {
      string(item.defaultEndpoint);
    }
    credentialHeaders(item.credentialHeaders, item.credential as unknown[]);
    return;
  }
  if (item.kind !== 'entries') {
    invalid();
  }
  limit(item.maxEntries, 50);
  ['entries', 'name', 'models', 'modelName'].forEach((key) => path(item[key]));
  const protocol = record(item.protocol);
  fields(protocol, ['path', 'equals']);
  path(protocol.path);
  string(protocol.equals);
  if (item.auth !== undefined) {
    const auth = record(item.auth);
    fields(auth, ['file', 'type', 'equals', 'key']);
    if (!ids.includes(String(auth.file))) {
      invalid();
    }
    path(auth.type);
    path(auth.key);
    string(auth.equals);
  }
}
/** 发行声明只有有限的静态取值操作，不接受表达式、脚本或任意文件引用。 */
export function parseLocalModelSources(value: unknown): readonly LocalModelSource[] {
  const root = record(value);
  fields(root, ['version', 'sources']);
  if (root.version !== 1 || !Array.isArray(root.sources) || root.sources.length > 16) {
    invalid();
  }
  const ids = new Set<string>();
  for (const raw of root.sources) {
    const source = record(raw);
    fields(source, ['id', 'label', 'files', 'mapping']);
    string(source.id);
    string(source.label);
    if (ids.has(source.id)) {
      invalid();
    }
    ids.add(source.id);
    if (!Array.isArray(source.files) || !source.files.length || source.files.length > 8) {
      invalid();
    }
    const fileIds = source.files.map(file);
    if (new Set(fileIds).size !== fileIds.length) {
      invalid();
    }
    if (source.mapping !== undefined) {
      mapping(source.mapping, fileIds);
    }
  }
  return root.sources as unknown as readonly LocalModelSource[];
}
