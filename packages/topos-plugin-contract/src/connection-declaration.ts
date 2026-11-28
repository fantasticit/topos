import { arrayOf, fail, memberOf, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';

export const CONNECTION_METHODS = [
  'connection.status',
  'connection.connect',
  'connection.disconnect',
] as const;
/** 宿主与界面共享的固定连接 RPC 名称。 */
export const PLUGIN_CONNECTION_RPC_METHODS = Object.freeze({
  status: 'plugin.connection.status',
  connect: 'plugin.connection.connect',
  disconnect: 'plugin.connection.disconnect',
  cancel: 'plugin.connection.cancel',
});
export interface PluginConnectionField {
  readonly key: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly placeholder?: string;
  readonly required?: boolean;
}
export interface PluginConnectionDeclaration {
  readonly kind: 'oauth' | 'apiKey' | 'endpoint' | 'none';
  readonly fields?: readonly PluginConnectionField[];
  readonly docsUrl?: string;
  readonly description?: string;
}
export interface PluginConnectionStatus {
  readonly state: 'connected' | 'disconnected' | 'needs-config' | 'error' | 'unavailable';
  readonly account?: { readonly name: string; readonly detail?: string };
  readonly reason?: string;
}

function bounded(value: unknown, name: string, max = 4096): string {
  const text = stringOf(value, name);
  return text.length <= max ? text : fail(`${name} 超过长度限制。`);
}
function optionalText(raw: Record<string, unknown>, key: string) {
  return raw[key] === undefined ? {} : { [key]: bounded(raw[key], key) };
}
function fieldOf(value: unknown): PluginConnectionField {
  const raw = objectOf(value, 'connection.fields');
  rejectUnknown(raw, ['key', 'label', 'secret', 'placeholder', 'required'], 'connection.fields');
  const key = bounded(raw.key, 'key', 64);
  if (
    !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key) ||
    ['constructor', 'prototype', '__proto__'].includes(key)
  ) {
    return fail('连接字段键不合法。');
  }
  for (const flag of ['secret', 'required']) {
    if (raw[flag] !== undefined && typeof raw[flag] !== 'boolean') {
      fail(`连接字段 ${flag} 必须是布尔值。`);
    }
  }
  return Object.freeze({
    key,
    label: bounded(raw.label, 'label', 200),
    ...optionalText(raw, 'placeholder'),
    ...(raw.secret === undefined ? {} : { secret: raw.secret as boolean }),
    ...(raw.required === undefined ? {} : { required: raw.required as boolean }),
  });
}

/** 固定协议方法不能被插件声明为自有 control，避免再次引入归属歧义。 */
export function assertConnectionControlOwnership(controls: readonly string[]): void {
  if (CONNECTION_METHODS.some((method) => controls.includes(method))) {
    fail('连接协议方法由平台契约拥有，不得列入插件 controls。');
  }
}

/** 配置声明与注册实现分开；连接通道由平台契约拥有。 */
export function parseConnectionDeclaration(value: unknown): PluginConnectionDeclaration {
  if (value === undefined) {
    return Object.freeze({ kind: 'none' });
  }
  const raw = objectOf(value, 'connection');
  rejectUnknown(raw, ['kind', 'fields', 'docsUrl', 'description'], 'connection');
  const kind = memberOf(raw.kind, ['oauth', 'apiKey', 'endpoint', 'none'], 'connection.kind');
  const fields =
    raw.fields === undefined ? undefined : arrayOf(raw.fields, 'connection.fields').map(fieldOf);
  if (
    fields !== undefined &&
    (fields.length > 20 || new Set(fields.map((field) => field.key)).size !== fields.length)
  ) {
    return fail('连接字段数量超限或包含重复键。');
  }
  if (raw.docsUrl !== undefined) {
    const url = new URL(bounded(raw.docsUrl, 'docsUrl'));
    if (url.protocol !== 'https:' || url.username || url.password) {
      return fail('连接文档地址必须使用 HTTPS。');
    }
  }
  return Object.freeze({
    kind,
    ...(fields === undefined ? {} : { fields: Object.freeze(fields) }),
    ...optionalText(raw, 'docsUrl'),
    ...optionalText(raw, 'description'),
  });
}

/** 只投影可公开的连接状态，不允许把凭据或任意插件对象送到界面。 */
export function connectionStatusOf(value: unknown): PluginConnectionStatus {
  const raw = objectOf(value, 'connection.status');
  rejectUnknown(raw, ['state', 'account', 'reason'], 'connection.status');
  const state = memberOf(
    raw.state,
    ['connected', 'disconnected', 'needs-config', 'error', 'unavailable'],
    'connection.status.state',
  );
  let account;
  if (raw.account !== undefined) {
    const row = objectOf(raw.account, 'account');
    rejectUnknown(row, ['name', 'detail'], 'account');
    account = Object.freeze({
      name: bounded(row.name, 'account.name', 200),
      ...optionalText(row, 'detail'),
    });
  }
  return Object.freeze({
    state,
    ...(account === undefined ? {} : { account }),
    ...optionalText(raw, 'reason'),
  });
}
