import { arrayOf, fail, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';

export interface ModelProviderDeclaration {
  readonly kind: string;
  readonly displayName: string;
  readonly icon: string;
  readonly defaultBaseUrl?: string;
  readonly local: boolean;
  readonly fields?: readonly {
    readonly key: string;
    readonly label: string;
    readonly secret: boolean;
  }[];
  /** 方法由贡献者声明，平台只解释操作语义，不复制插件控制标识。 */
  readonly controls: Readonly<{
    detect: string;
    listModels: string;
    pullModel?: string;
    status?: string;
    cancel?: string;
    removeModel?: string;
  }>;
}

export function parseModelProviders(
  value: unknown,
  controls: readonly string[],
): readonly ModelProviderDeclaration[] {
  if (value === undefined) {
    return [];
  }
  const result = arrayOf(value, 'modelProviders').map((item) => providerOf(item, controls));
  if (new Set(result.map((one) => one.kind)).size !== result.length) {
    fail('供应商种类不得重复。');
  }
  return Object.freeze(result);
}

function providerOf(value: unknown, controls: readonly string[]): ModelProviderDeclaration {
  const raw = objectOf(value, 'modelProvider');
  rejectUnknown(
    raw,
    ['kind', 'displayName', 'icon', 'defaultBaseUrl', 'local', 'fields', 'controls'],
    'modelProvider',
  );
  const kind = stringOf(raw.kind, 'kind');
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(kind) || typeof raw.local !== 'boolean') {
    fail('供应商种类或本机属性无效。');
  }
  const methods =
    raw.controls === undefined ? standardMethods(controls) : objectOf(raw.controls, 'controls');
  rejectUnknown(
    methods,
    ['detect', 'listModels', 'pullModel', 'status', 'cancel', 'removeModel'],
    'controls',
  );
  for (const name of ['detect', 'listModels']) {
    stringOf(methods[name], name);
  }
  if (
    Object.values(methods).some(
      (method) => typeof method !== 'string' || !controls.includes(method),
    )
  ) {
    fail('供应商操作必须在插件控制声明中登记。');
  }
  if (
    methods.pullModel !== undefined &&
    (methods.status === undefined || methods.cancel === undefined)
  ) {
    fail('获取模型必须提供状态与取消操作。');
  }
  const baseUrl =
    raw.defaultBaseUrl === undefined ? undefined : stringOf(raw.defaultBaseUrl, 'defaultBaseUrl');
  if (baseUrl !== undefined && !['http:', 'https:'].includes(new URL(baseUrl).protocol)) {
    fail('供应商地址仅支持 HTTP。');
  }
  const fields =
    raw.fields === undefined
      ? undefined
      : arrayOf(raw.fields, 'fields').map((item) => {
          const field = objectOf(item, 'field');
          rejectUnknown(field, ['key', 'label', 'secret'], 'field');
          if (typeof field.secret !== 'boolean') {
            fail('字段必须明确凭据属性。');
          }
          return Object.freeze({
            key: stringOf(field.key, 'key'),
            label: stringOf(field.label, 'label'),
            secret: field.secret,
          });
        });
  return Object.freeze({
    kind,
    displayName: stringOf(raw.displayName, 'displayName'),
    icon: stringOf(raw.icon, 'icon'),
    local: raw.local,
    ...(baseUrl === undefined ? {} : { defaultBaseUrl: baseUrl }),
    ...(fields === undefined ? {} : { fields: Object.freeze(fields) }),
    controls: Object.freeze({ ...methods }) as ModelProviderDeclaration['controls'],
  });
}

export function modelProviderDeclarations(raw: Record<string, unknown>) {
  return raw.modelProviders === undefined
    ? {}
    : {
        modelProviders: parseModelProviders(
          raw.modelProviders,
          arrayOf(raw.controls, 'controls').map((one) => stringOf(one, 'control')),
        ),
      };
}

function standardMethods(controls: readonly string[]): Record<string, string> {
  const methods: Record<string, string> = {};
  for (const operation of [
    'detect',
    'listModels',
    'pullModel',
    'status',
    'cancel',
    'removeModel',
  ]) {
    const matches = controls.filter((method) => method.split('.').at(-1) === operation);
    if (matches.length > 1) {
      fail('供应商操作存在歧义，请明确声明操作映射。');
    }
    if (matches[0] !== undefined) {
      methods[operation] = matches[0];
    }
  }
  return methods;
}
