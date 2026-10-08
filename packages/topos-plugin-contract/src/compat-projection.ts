export type CompatJsonType = 'null' | 'boolean' | 'number' | 'string' | 'array' | 'object';

export type CompatConditionV1 =
  | { readonly op: 'type'; readonly pointer: string; readonly value: CompatJsonType }
  | {
      readonly op: 'equals';
      readonly pointer: string;
      readonly value: null | boolean | number | string;
    };

export type CompatTemplateV1 =
  | { readonly op: 'copy'; readonly pointer: string }
  | { readonly op: 'enum'; readonly value: CompatStructuralEnum }
  | { readonly op: 'one' }
  | { readonly op: 'array'; readonly items: readonly CompatTemplateV1[] }
  | {
      readonly op: 'object';
      readonly fields: readonly {
        readonly key: string;
        readonly value: CompatTemplateV1;
      }[];
    };

export type CompatStructuralEnum = (typeof COMPAT_STRUCTURAL_ENUMS)[number];

export interface CompatProjectionRuleV1 {
  readonly cases: readonly {
    readonly when: readonly CompatConditionV1[];
    readonly then: CompatTemplateV1;
  }[];
  readonly else: { readonly kind: 'none' };
}

export interface CompatEventProjectionRulesV1 {
  readonly eventType: string;
  readonly model: CompatProjectionRuleV1;
  readonly ui: CompatProjectionRuleV1;
}

export interface CompatProjectionRulesV1 {
  readonly version: 1;
  readonly events: readonly CompatEventProjectionRulesV1[];
}

export class CompatProjectionSchemaError extends Error {
  readonly code = 'PLUGIN_COMPAT_PROJECTION_INVALID';

  constructor(message: string) {
    super(message);
    this.name = 'CompatProjectionSchemaError';
  }
}

const MAX_DEPTH = 24;
const MAX_NODES = 2_048;
const MAX_STRING_BYTES = 65_536;
const MAX_PROGRAM_STRING_BYTES = 262_144;
const MAX_EVENT_RULES = 256;
const MAX_CASE_RULES = 512;
const MAX_POINTER_SEGMENTS = 32;
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const JSON_TYPES = ['null', 'boolean', 'number', 'string', 'array', 'object'] as const;

const COMPAT_STRUCTURAL_ENUMS = [
  'operation',
  'none',
  'system',
  'message',
  'replace',
  'slot',
  'user',
  'assistant',
  'tool',
  'text',
  'reasoning',
  'blob',
  'tool_use',
  'tool_result',
  'descriptor',
  'surface-instance',
  'inline',
  'markdown',
  'plain',
  'prose',
  'fields',
  'chips',
  'items',
] as const;

interface Budget {
  nodes: number;
  stringBytes: number;
  cases: number;
}

type Raw = Record<string, unknown>;

function fail(message: string): never {
  throw new CompatProjectionSchemaError(message);
}

function rawObject(value: unknown, name: string): Raw {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是普通对象。`);
  }
  return value as Raw;
}

function arrayValues(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    return fail(`${name} 必须是数组。`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Object.keys(descriptors).filter((key) => key !== 'length');
  if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
    return fail(`${name} 不得稀疏或含额外字段。`);
  }
  return Object.freeze(
    keys.map((key) => {
      const descriptor = descriptors[key]!;
      if (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        return fail(`${name}[${key}] 必须是 data property。`);
      }
      return descriptor.value;
    }),
  );
}

function own(raw: Raw, key: string, name: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(raw, key);
  if (descriptor === undefined) {
    return undefined;
  }
  if (!Object.hasOwn(descriptor, 'value')) {
    return fail(`${name}.${key} 必须是 data property。`);
  }
  return descriptor.value;
}

function exact(raw: Raw, keys: readonly string[], name: string): void {
  const unknown = Object.keys(raw).filter((key) => !keys.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
  for (const key of keys) {
    if (!Object.hasOwn(raw, key)) {
      fail(`${name} 缺少 ${key}。`);
    }
  }
}

function count(budget: Budget, depth: number): void {
  budget.nodes += 1;
  if (depth > MAX_DEPTH) {
    fail(`历史兼容投影规则超过最大深度 ${String(MAX_DEPTH)}。`);
  }
  if (budget.nodes > MAX_NODES) {
    fail(`历史兼容投影规则超过最大节点数 ${String(MAX_NODES)}。`);
  }
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function string(value: unknown, name: string, budget?: Budget): string {
  if (typeof value !== 'string' || value === '') {
    return fail(`${name} 必须是大小受限的非空字符串。`);
  }
  const bytes = utf8Length(value);
  if (bytes > MAX_STRING_BYTES) {
    return fail(`${name} 必须是大小受限的非空字符串。`);
  }
  if (budget !== undefined) {
    budget.stringBytes += bytes;
    if (budget.stringBytes > MAX_PROGRAM_STRING_BYTES) {
      return fail(`历史兼容投影程序字符串超过最大字节数 ${String(MAX_PROGRAM_STRING_BYTES)}。`);
    }
  }
  return value;
}

export function parseCompatJsonPointer(value: unknown, name = 'pointer'): readonly string[] {
  const pointer = string(value, name);
  if (!pointer.startsWith('/')) {
    return fail(`${name} 必须是以 / 开头的 JSON pointer。`);
  }
  const encodedSegments = pointer.slice(1).split('/');
  if (encodedSegments.length > MAX_POINTER_SEGMENTS) {
    return fail(`${name} pointer 超过最大深度 ${String(MAX_POINTER_SEGMENTS)}。`);
  }
  return Object.freeze(
    encodedSegments.map((encoded) => {
      if (/~(?:[^01]|$)/u.test(encoded)) {
        return fail(`${name} 含非法转义。`);
      }
      const segment = encoded.replaceAll('~1', '/').replaceAll('~0', '~');
      if (FORBIDDEN_SEGMENTS.has(segment)) {
        return fail(`${name} 不得访问 ${segment}。`);
      }
      return segment;
    }),
  );
}

function conditionOf(value: unknown, name: string, budget: Budget): CompatConditionV1 {
  count(budget, 1);
  const raw = rawObject(value, name);
  const op = own(raw, 'op', name);
  if (op === 'type') {
    exact(raw, ['op', 'pointer', 'value'], name);
    const type = own(raw, 'value', name);
    if (!(JSON_TYPES as readonly unknown[]).includes(type)) {
      return fail(`${name}.value 不是受支持的 JSON 类型。`);
    }
    const pointer = string(own(raw, 'pointer', name), `${name}.pointer`, budget);
    parseCompatJsonPointer(pointer, `${name}.pointer`);
    return Object.freeze({ op, pointer, value: type as CompatJsonType });
  }
  if (op === 'equals') {
    exact(raw, ['op', 'pointer', 'value'], name);
    const compared = own(raw, 'value', name);
    if (!(
      compared === null ||
      typeof compared === 'string' ||
      typeof compared === 'boolean' ||
      (typeof compared === 'number' && Number.isFinite(compared))
    )) {
      return fail(`${name}.value 必须是有限 JSON 标量。`);
    }
    if (typeof compared === 'string') {
      string(compared, `${name}.value`, budget);
    }
    const pointer = string(own(raw, 'pointer', name), `${name}.pointer`, budget);
    parseCompatJsonPointer(pointer, `${name}.pointer`);
    return Object.freeze({ op, pointer, value: compared });
  }
  return fail(`${name}.op 不是受支持的条件。`);
}

function templateOf(value: unknown, name: string, budget: Budget, depth = 0): CompatTemplateV1 {
  count(budget, depth);
  const raw = rawObject(value, name);
  const op = own(raw, 'op', name);
  if (op === 'copy') {
    exact(raw, ['op', 'pointer'], name);
    const pointer = string(own(raw, 'pointer', name), `${name}.pointer`, budget);
    parseCompatJsonPointer(pointer, `${name}.pointer`);
    return Object.freeze({ op, pointer });
  }
  if (op === 'enum') {
    exact(raw, ['op', 'value'], name);
    const enumValue = own(raw, 'value', name);
    if (!(COMPAT_STRUCTURAL_ENUMS as readonly unknown[]).includes(enumValue)) {
      return fail(`${name}.value 不是受支持的结构枚举；模板不得携带 literal 正文。`);
    }
    string(enumValue, `${name}.value`, budget);
    return Object.freeze({ op, value: enumValue as CompatStructuralEnum });
  }
  if (op === 'one') {
    exact(raw, ['op'], name);
    return Object.freeze({ op });
  }
  if (op === 'array') {
    exact(raw, ['op', 'items'], name);
    const items = arrayValues(own(raw, 'items', name), `${name}.items`);
    return Object.freeze({
      op,
      items: Object.freeze(
        items.map((item, index) =>
          templateOf(item, `${name}.items[${String(index)}]`, budget, depth + 1),
        ),
      ),
    });
  }
  if (op === 'object') {
    exact(raw, ['op', 'fields'], name);
    const fields = arrayValues(own(raw, 'fields', name), `${name}.fields`);
    const seen = new Set<string>();
    return Object.freeze({
      op,
      fields: Object.freeze(
        fields.map((field, index) => {
          const fieldName = `${name}.fields[${String(index)}]`;
          const item = rawObject(field, fieldName);
          exact(item, ['key', 'value'], fieldName);
          const key = string(own(item, 'key', fieldName), `${fieldName}.key`, budget);
          if (FORBIDDEN_SEGMENTS.has(key) || seen.has(key)) {
            return fail(`${fieldName}.key 非法或重复。`);
          }
          seen.add(key);
          return Object.freeze({
            key,
            value: templateOf(
              own(item, 'value', fieldName),
              `${fieldName}.value`,
              budget,
              depth + 1,
            ),
          });
        }),
      ),
    });
  }
  return fail(`${name} 含未知模板操作；模板不得携带 literal 正文。`);
}

function ruleOf(value: unknown, name: string, budget: Budget): CompatProjectionRuleV1 {
  const raw = rawObject(value, name);
  exact(raw, ['cases', 'else'], name);
  const otherwise = rawObject(own(raw, 'else', name), `${name}.else`);
  exact(otherwise, ['kind'], `${name}.else`);
  if (own(otherwise, 'kind', `${name}.else`) !== 'none') {
    return fail(`${name}.else 必须显式为 none。`);
  }
  const cases = arrayValues(own(raw, 'cases', name), `${name}.cases`);
  budget.cases += cases.length;
  if (budget.cases > MAX_CASE_RULES) {
    fail(`历史兼容投影规则数量超过最大值 ${String(MAX_CASE_RULES)}。`);
  }
  return Object.freeze({
    cases: Object.freeze(
      cases.map((branch, index) => {
        const branchName = `${name}.cases[${String(index)}]`;
        const item = rawObject(branch, branchName);
        exact(item, ['when', 'then'], branchName);
        const when = arrayValues(own(item, 'when', branchName), `${branchName}.when`);
        if (when.length === 0) {
          return fail(`${branchName}.when 必须含至少一个条件。`);
        }
        return Object.freeze({
          when: Object.freeze(
            when.map((condition, conditionIndex) =>
              conditionOf(condition, `${branchName}.when[${String(conditionIndex)}]`, budget),
            ),
          ),
          then: templateOf(own(item, 'then', branchName), `${branchName}.then`, budget),
        });
      }),
    ),
    else: Object.freeze({ kind: 'none' as const }),
  });
}

function eventTypeOf(value: unknown, name: string, budget?: Budget): string {
  const eventType = string(value, name, budget);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(eventType)) {
    return fail(`${name} 必须是精确事件标识。`);
  }
  return eventType;
}

export function parseCompatProjectionRulesV1(
  value: unknown,
  claimedEventTypes: readonly string[],
): CompatProjectionRulesV1 {
  const raw = rawObject(value, 'compatProjection');
  exact(raw, ['version', 'events'], 'compatProjection');
  if (own(raw, 'version', 'compatProjection') !== 1) {
    fail('compatProjection.version 必须是 1。');
  }
  const claims = claimedEventTypes.map((claim, index) =>
    eventTypeOf(claim, `claimedEventTypes[${String(index)}]`),
  );
  if (new Set(claims).size !== claims.length) {
    fail('claimedEventTypes 不得重复。');
  }
  const events = arrayValues(own(raw, 'events', 'compatProjection'), 'compatProjection.events');
  if (events.length > MAX_EVENT_RULES) {
    fail(`历史兼容投影事件规则数量超过最大值 ${String(MAX_EVENT_RULES)}。`);
  }
  const budget: Budget = { nodes: 0, stringBytes: 0, cases: 0 };
  const parsed = events.map((event, index): CompatEventProjectionRulesV1 => {
    const name = `compatProjection.events[${String(index)}]`;
    const item = rawObject(event, name);
    exact(item, ['eventType', 'model', 'ui'], name);
    return Object.freeze({
      eventType: eventTypeOf(own(item, 'eventType', name), `${name}.eventType`, budget),
      model: ruleOf(own(item, 'model', name), `${name}.model`, budget),
      ui: ruleOf(own(item, 'ui', name), `${name}.ui`, budget),
    });
  });
  const ids = parsed.map((event) => event.eventType);
  if (new Set(ids).size !== ids.length) {
    fail('compatProjection.events 含重复事件规则。');
  }
  const claimSet = new Set(claims);
  const extra = ids.filter((id) => !claimSet.has(id));
  const missing = claims.filter((id) => !ids.includes(id));
  if (extra.length > 0) {
    fail(`compatProjection.events 含多余规则：${extra.join('、')}。`);
  }
  if (missing.length > 0) {
    fail(`compatProjection.events 缺少规则：${missing.join('、')}。`);
  }
  return Object.freeze({ version: 1, events: Object.freeze(parsed) });
}
