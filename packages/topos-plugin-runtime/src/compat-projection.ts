import { isProxy } from 'node:util/types';

import type {
  CompatConditionV1,
  CompatJsonType,
  CompatProjectionRuleV1,
  CompatProjectionRulesV1,
  CompatTemplateV1,
} from '@topos/plugin-contract';
import { parseCompatJsonPointer, parseCompatProjectionRulesV1 } from '@topos/plugin-contract';
import {
  modelProjectionOf,
  uiPresentationOf,
  type ModelProjectionV1,
  type UiPresentationV1,
} from '@topos/core/protocol';
import { fabricatedStrings, type Projection } from '@topos/core/extension';

export class CompatProjectionError extends Error {
  readonly code = 'PLUGIN_COMPAT_PROJECTION_FAILED';

  constructor(message: string) {
    super(message);
    this.name = 'CompatProjectionError';
  }
}

export interface CompatProjectionEvent {
  readonly extType: string;
}

export interface CompatProjectionResult {
  readonly model: ModelProjectionV1;
  readonly ui: UiPresentationV1;
}

export interface CompatProjectionCapsule {
  load(): Promise<unknown>;
}

const MAX_EVENT_DEPTH = 32;
const MAX_EVENT_NODES = 8_192;
const MAX_EVENT_STRING_BYTES = 1_048_576;
const MAX_OUTPUT_BYTES = 262_144;
const MAX_OUTPUT_BLOCKS = 128;
const missing = Symbol('missing');
type Missing = typeof missing;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

interface JsonBudget {
  nodes: number;
}

function fail(message: string): never {
  throw new CompatProjectionError(message);
}

type JsonDescriptors = Record<string, PropertyDescriptor>;

function dataEntries(
  descriptors: JsonDescriptors,
  name: string,
  allowArrayLength = false,
): [string, PropertyDescriptor][] {
  if (Reflect.ownKeys(descriptors).some((key) => typeof key === 'symbol')) {
    return fail(`${name} 不得含 symbol 字段。`);
  }
  const entries = Object.entries(descriptors);
  for (const [key, descriptor] of entries) {
    if (
      !(allowArrayLength && key === 'length') &&
      (!descriptor.enumerable || !Object.hasOwn(descriptor, 'value'))
    ) {
      return fail(`${name}.${key} 必须是 enumerable data property。`);
    }
  }
  return entries;
}

function safeArray(
  value: readonly unknown[],
  name: string,
  seen: Set<object>,
  budget: JsonBudget,
  depth: number,
): Json[] {
  const entries = dataEntries(Object.getOwnPropertyDescriptors(value), name, true)
    .filter(([key]) => key !== 'length')
    .sort(([left], [right]) => Number(left) - Number(right));
  const keys = entries.map(([key]) => key);
  if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) {
    return fail(`${name} 数组不得稀疏或含额外字段。`);
  }
  return entries.map(([key, descriptor]) =>
    safeJson(descriptor.value, `${name}[${key}]`, seen, budget, depth + 1),
  );
}

function safeObject(
  value: object,
  name: string,
  seen: Set<object>,
  budget: JsonBudget,
  depth: number,
): Record<string, Json> {
  const entries = dataEntries(Object.getOwnPropertyDescriptors(value), name).sort(
    ([left], [right]) => left.localeCompare(right),
  );
  const result: Record<string, Json> = Object.create(null) as Record<string, Json>;
  for (const [key, descriptor] of entries) {
    result[key] = safeJson(descriptor.value, `${name}.${key}`, seen, budget, depth + 1);
  }
  return result;
}

function safeJson(
  value: unknown,
  name: string,
  seen: Set<object>,
  budget: JsonBudget,
  depth = 0,
): Json {
  budget.nodes += 1;
  if (depth > MAX_EVENT_DEPTH || budget.nodes > MAX_EVENT_NODES) {
    return fail(`${name} 超过历史兼容投影的资源上限。`);
  }
  if (value === null || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fail(`${name} 含非有限数。`);
  }
  if (typeof value === 'string') {
    return Buffer.byteLength(value) <= MAX_EVENT_STRING_BYTES
      ? value
      : fail(`${name} 字符串超过资源上限。`);
  }
  if (typeof value !== 'object') {
    return fail(`${name} 含非 JSON 值。`);
  }
  if (isProxy(value)) {
    return fail(`${name} 不得包含 Proxy。`);
  }
  if (seen.has(value)) {
    return fail(`${name} 含循环引用。`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null && !Array.isArray(value)) {
    return fail(`${name} 必须只含普通 JSON 对象。`);
  }
  seen.add(value);
  try {
    return Array.isArray(value)
      ? safeArray(value, name, seen, budget, depth)
      : safeObject(value, name, seen, budget, depth);
  } finally {
    seen.delete(value);
  }
}

function normalizeEvent(event: CompatProjectionEvent): Json & { readonly extType: string } {
  const normalized = safeJson(event, 'event', new Set(), { nodes: 0 });
  if (
    normalized === null ||
    Array.isArray(normalized) ||
    typeof normalized !== 'object' ||
    typeof normalized.extType !== 'string'
  ) {
    return fail('event.extType 必须是字符串。');
  }
  return normalized as Json & { readonly extType: string };
}

function readPointer(root: Json, pointer: string, required: boolean): Json | Missing {
  let current: Json = root;
  for (const segment of parseCompatJsonPointer(pointer)) {
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9]\d*)$/u.test(segment) || Number(segment) >= current.length) {
        return fail(`JSON pointer ${pointer} 的数组下标越界。`);
      }
      current = current[Number(segment)]!;
      continue;
    }
    if (current === null || typeof current !== 'object') {
      return required ? fail(`JSON pointer ${pointer} 穿过非容器值。`) : missing;
    }
    if (!Object.hasOwn(current, segment)) {
      if (segment in current) {
        return fail(`JSON pointer ${pointer} 只允许读取 own property。`);
      }
      return required ? fail(`JSON pointer ${pointer} 指向缺失字段。`) : missing;
    }
    current = current[segment]!;
  }
  return current;
}

function jsonType(value: Json): CompatJsonType {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value as CompatJsonType;
}

function conditionMatches(condition: CompatConditionV1, event: Json): boolean {
  const value = readPointer(event, condition.pointer, false);
  if (value === missing) {
    return false;
  }
  return condition.op === 'type' ? jsonType(value) === condition.value : value === condition.value;
}

function materialize(template: CompatTemplateV1, event: Json): Json {
  if (template.op === 'copy') {
    const value = readPointer(event, template.pointer, true);
    if (value === missing) {
      return fail(`JSON pointer ${template.pointer} 指向缺失字段。`);
    }
    return value;
  }
  if (template.op === 'enum') {
    return template.value;
  }
  if (template.op === 'one') {
    return 1;
  }
  if (template.op === 'array') {
    return template.items.map((item) => materialize(item, event));
  }
  const result: Record<string, Json> = Object.create(null) as Record<string, Json>;
  for (const field of template.fields) {
    result[field.key] = materialize(field.value, event);
  }
  return result;
}

function applyRule(rule: CompatProjectionRuleV1, event: Json): Json {
  const branch = rule.cases.find((candidate) =>
    candidate.when.every((condition) => conditionMatches(condition, event)),
  );
  return branch === undefined
    ? ({ version: 1, kind: 'none' } as const)
    : materialize(branch.then, event);
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const raw = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(raw)
      .sort()
      .map((key) => [key, canonical(raw[key])]),
  );
}

function canonicalBytes(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function contentBlockCount(model: ModelProjectionV1, ui: UiPresentationV1): number {
  const modelBlocks = model.kind === 'operation' ? model.operation.content.length : 0;
  if (ui.kind === 'descriptor') {
    return modelBlocks + (ui.descriptor.blocks?.length ?? 0);
  }
  if (ui.kind === 'surface-instance') {
    return modelBlocks + (ui.fallback.blocks?.length ?? 0);
  }
  return modelBlocks;
}

function assertClosedOutput(raw: Json, parsed: ModelProjectionV1 | UiPresentationV1): void {
  if (canonicalBytes(raw) !== canonicalBytes(parsed)) {
    fail('历史兼容投影输出含闭合协议之外的字段。');
  }
}

function assertOutputBudget(model: ModelProjectionV1, ui: UiPresentationV1): void {
  const bytes = Buffer.byteLength(canonicalBytes({ model, ui }));
  if (bytes > MAX_OUTPUT_BYTES) {
    fail(`历史兼容投影输出超过最大字节数 ${String(MAX_OUTPUT_BYTES)}。`);
  }
  if (contentBlockCount(model, ui) > MAX_OUTPUT_BLOCKS) {
    fail(`历史兼容投影输出超过最大内容块数量 ${String(MAX_OUTPUT_BLOCKS)}。`);
  }
}

function assertRecordedModelText(event: Json, model: ModelProjectionV1): void {
  if (model.kind !== 'operation') {
    return;
  }
  const fabricated = fabricatedStrings(event, model.operation as Projection);
  if (fabricated.length > 0) {
    fail(`历史兼容投影制造了事件中不存在的模型文本：${fabricated.join('、')}。`);
  }
}

/** 纯解释 exact event rule；不读取 activation registry，也不执行 owner 代码。 */
export function projectCompatEvent<Event extends CompatProjectionEvent>(
  document: CompatProjectionRulesV1,
  event: Event,
): CompatProjectionResult {
  const normalized = normalizeEvent(event);
  const rule = document.events.find((candidate) => candidate.eventType === normalized.extType);
  if (rule === undefined) {
    return fail(`历史事件 ${normalized.extType} 没有规则。`);
  }
  const rawModel = applyRule(rule.model, normalized);
  const model = modelProjectionOf(rawModel);
  if (model === undefined) {
    return fail(`历史事件 ${normalized.extType} 的模型投影不符合闭合协议。`);
  }
  assertClosedOutput(rawModel, model);
  assertRecordedModelText(normalized, model);
  const rawUi = applyRule(rule.ui, normalized);
  const ui = uiPresentationOf(rawUi);
  if (ui === undefined) {
    return fail(`历史事件 ${normalized.extType} 的界面投影不符合闭合协议。`);
  }
  assertClosedOutput(rawUi, ui);
  assertOutputBudget(model, ui);
  return Object.freeze({ model, ui });
}

/** Capsule module namespace 只是传输壳；只接受唯一 default 的纯数据并再次过 schema。 */
export async function loadCompatProjectionRules(
  capsule: CompatProjectionCapsule,
  claimedEventTypes: readonly string[],
): Promise<CompatProjectionRulesV1> {
  const namespace = capsule.load();
  const loaded = await namespace;
  if (isProxy(loaded) || typeof loaded !== 'object' || loaded === null || Array.isArray(loaded)) {
    return fail('历史兼容 capsule 必须返回模块 namespace。');
  }
  const descriptors = Object.getOwnPropertyDescriptors(loaded);
  const ownKeys = Reflect.ownKeys(descriptors);
  const stringKeys = ownKeys.filter((key): key is string => typeof key === 'string');
  const symbolKeys = ownKeys.filter((key): key is symbol => typeof key === 'symbol');
  const moduleTag = Reflect.getOwnPropertyDescriptor(loaded, Symbol.toStringTag);
  const validModuleTag =
    symbolKeys.length === 0 ||
    (symbolKeys.length === 1 &&
      symbolKeys[0] === Symbol.toStringTag &&
      moduleTag?.value === 'Module' &&
      moduleTag.enumerable === false);
  if (
    stringKeys.length !== 1 ||
    stringKeys[0] !== 'default' ||
    !validModuleTag ||
    !Object.hasOwn(descriptors, 'default') ||
    !Object.hasOwn(descriptors.default!, 'value')
  ) {
    return fail('历史兼容 capsule 只能导出唯一的 default data。');
  }
  const data = safeJson(descriptors.default!.value, 'compatProjection', new Set(), { nodes: 0 });
  return parseCompatProjectionRulesV1(data, claimedEventTypes);
}
