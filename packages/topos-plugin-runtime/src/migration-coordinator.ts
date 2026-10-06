import { createHash } from 'node:crypto';

import { pluginKeyOf, type PluginMigrationDeclaration } from '@topos/plugin-contract';
import { SYSTEM_CONFIG_KEY, type DocStore } from '@topos/core';
import type { PluginMigrationPlan } from '@topos/plugin-node-api';

import type { PluginPreActivationBlock, PluginRuntimeCatalogEntry } from './host-runtime.js';

const MISSING = Symbol('missing');
const FORBIDDEN_POINTER_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export type PluginMigrationState = 'complete' | 'pending' | 'failed' | 'skipped';

export interface PluginMigrationReport {
  readonly pluginId: string;
  readonly state: PluginMigrationState;
  readonly code?: string;
  readonly reason?: string;
}

export interface PluginMigrationCoordinatorOptions {
  /** installed 插件必须由组合根先验证授信摘要；缺省只运行随发行物插件。 */
  readonly allowInstalled?: (entry: PluginRuntimeCatalogEntry) => boolean;
}

type LoadedDocument = Readonly<{ key: string; value: unknown }>;

interface MigrationJournal {
  readonly version: 1;
  readonly pluginId: string;
  readonly pluginVersion: string;
  readonly inputDigest: string;
  readonly planDigest: string;
  readonly plan: PluginMigrationPlan;
}

const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

const docKeyOf = (locator: string): string | undefined =>
  locator.startsWith('doc:') ? locator.slice('doc:'.length) : undefined;

function pointerSegments(pointer: string): readonly string[] {
  if (pointer === '') {
    return [];
  }
  if (!pointer.startsWith('/')) {
    throw new TypeError(`JSON Pointer 必须为空或以 / 开头：${pointer}`);
  }
  const segments = pointer
    .slice(1)
    .split('/')
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (segments.some((segment) => FORBIDDEN_POINTER_SEGMENTS.has(segment))) {
    throw new TypeError(`JSON Pointer 含禁止的原型链字段：${pointer}`);
  }
  return segments;
}

function childAt(root: unknown, segment: string): unknown | typeof MISSING {
  if (Array.isArray(root)) {
    const index = Number(segment);
    return Number.isInteger(index) &&
      index >= 0 &&
      index < root.length &&
      Object.hasOwn(root, index)
      ? root[index]
      : MISSING;
  }
  return typeof root === 'object' && root !== null && Object.hasOwn(root, segment)
    ? (root as Record<string, unknown>)[segment]
    : MISSING;
}

function defineData(record: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function valueAt(root: unknown, pointer: string): unknown | typeof MISSING {
  let current = root;
  for (const segment of pointerSegments(pointer)) {
    current = childAt(current, segment);
    if (current === MISSING) {
      return MISSING;
    }
  }
  return current;
}

function setAt(root: unknown, pointer: string, value: unknown): unknown {
  const segments = pointerSegments(pointer);
  if (segments.length === 0) {
    return value;
  }
  const cloned = structuredClone(root) as unknown;
  if (typeof cloned !== 'object' || cloned === null || Array.isArray(cloned)) {
    throw new TypeError('非对象文档只能整体替换。');
  }
  let current = cloned as Record<string, unknown>;
  for (const segment of segments.slice(0, -1)) {
    const next = Object.hasOwn(current, segment) ? current[segment] : undefined;
    if (typeof next === 'object' && next !== null && !Array.isArray(next)) {
      current = next as Record<string, unknown>;
    } else {
      const created: Record<string, unknown> = {};
      defineData(current, segment, created);
      current = created;
    }
  }
  defineData(current, segments.at(-1)!, value);
  return cloned;
}

function deleteAt(
  root: unknown,
  pointer: string,
): { readonly changed: boolean; readonly value: unknown } {
  const segments = pointerSegments(pointer);
  const cloned = structuredClone(root) as unknown;
  let current = cloned;
  for (const segment of segments.slice(0, -1)) {
    current = childAt(current, segment);
    if (current === MISSING) {
      return { changed: false, value: root };
    }
  }
  const last = segments.at(-1)!;
  if (Array.isArray(current)) {
    const index = Number(last);
    if (!Number.isInteger(index) || index < 0 || index >= current.length) {
      return { changed: false, value: root };
    }
    current.splice(index, 1);
    return { changed: true, value: cloned };
  }
  if (typeof current !== 'object' || current === null || !Object.hasOwn(current, last)) {
    return { changed: false, value: root };
  }
  delete (current as Record<string, unknown>)[last];
  return { changed: true, value: cloned };
}

function isJsonValue(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value !== 'object' || ancestors.has(value)) {
    return false;
  }
  const array = Array.isArray(value);
  const expectedPrototype = array ? Array.prototype : Object.prototype;
  if (![expectedPrototype, null].includes(Object.getPrototypeOf(value) as object | null)) {
    return false;
  }
  ancestors.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(descriptors).filter((key) => !array || key !== 'length');
  const valid = keys.every(
    (key) =>
      typeof key === 'string' &&
      descriptors[key]!.enumerable &&
      'value' in descriptors[key]! &&
      isJsonValue(descriptors[key]!.value, ancestors),
  );
  const dense = !array || Object.keys(value).length === value.length;
  ancestors.delete(value);
  return valid && dense;
}

function ownValue(record: Record<string, unknown>, key: string): unknown | typeof MISSING {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : MISSING;
}

function plainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  return [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);
}

function validPointer(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  try {
    pointerSegments(value);
    return true;
  } catch {
    return false;
  }
}

function validWrite(value: unknown): boolean {
  const target = plainRecord(value) ? ownValue(value, 'target') : MISSING;
  return (
    plainRecord(target) &&
    typeof ownValue(target, 'locator') === 'string' &&
    validPointer(ownValue(target, 'selector')) &&
    ownValue(value as Record<string, unknown>, 'value') !== MISSING
  );
}

function validCleanup(value: unknown): boolean {
  return (
    plainRecord(value) &&
    typeof ownValue(value, 'sourceId') === 'string' &&
    validPointer(ownValue(value, 'selector'))
  );
}

type PlanCheck =
  { readonly ok: true } | { readonly ok: false; readonly code: string; readonly reason: string };

const invalidPlan = (code: string, reason: string): PlanCheck => ({ ok: false, code, reason });

function validPlan(migration: PluginMigrationDeclaration, plan: PluginMigrationPlan): PlanCheck {
  if (!plainRecord(plan) || !isJsonValue(plan)) {
    return invalidPlan('MIGRATION_PLAN_INVALID', '迁移计划不是纯 JSON 对象。');
  }
  const writes = ownValue(plan, 'writes');
  const secretWrites = ownValue(plan, 'secretWrites');
  const cleanup = ownValue(plan, 'cleanup');
  if (!Array.isArray(writes) || !Array.isArray(secretWrites) || !Array.isArray(cleanup)) {
    return invalidPlan('MIGRATION_PLAN_INVALID', '迁移计划三张清单不完整。');
  }
  if (secretWrites.length > 0) {
    return invalidPlan(
      'MIGRATION_SECRET_UNSUPPORTED',
      '凭据迁移必须等待通用凭据库接入，不能写入普通文档。',
    );
  }
  if (!writes.every(validWrite) || !cleanup.every(validCleanup)) {
    return invalidPlan('MIGRATION_PLAN_INVALID', '迁移计划元素格式无效。');
  }
  const typedWrites = writes as unknown as PluginMigrationPlan['writes'];
  const typedCleanup = cleanup as unknown as PluginMigrationPlan['cleanup'];
  const undeclared = typedWrites.find(
    (write) =>
      !migration.targets.some(
        (target) =>
          target.locator === write.target.locator &&
          target.selectors.some(
            (prefix) =>
              write.target.selector === prefix ||
              prefix === '' ||
              write.target.selector.startsWith(`${prefix}/`),
          ),
      ),
  );
  if (undeclared !== undefined) {
    return invalidPlan(
      'MIGRATION_TARGET_UNDECLARED',
      `迁移计划写入了未声明目标 ${undeclared.target.locator}${undeclared.target.selector}。`,
    );
  }
  const invalidCleanup = typedCleanup.find((item) => {
    const source = migration.legacySources.find((one) => one.id === item.sourceId);
    return source === undefined || !source.selectors.includes(item.selector);
  });
  return invalidCleanup === undefined
    ? { ok: true }
    : invalidPlan(
        'MIGRATION_CLEANUP_UNDECLARED',
        `迁移计划清理了未声明来源 ${invalidCleanup.sourceId}${invalidCleanup.selector}。`,
      );
}

async function documentOf(
  docs: DocStore,
  locator: string,
  cache: Map<string, LoadedDocument>,
): Promise<LoadedDocument | undefined> {
  const cached = cache.get(locator);
  if (cached !== undefined) {
    return cached;
  }
  const key = docKeyOf(locator);
  if (key === undefined) {
    return undefined;
  }
  const raw = await docs.read(key);
  if (raw === null) {
    return undefined;
  }
  const loaded = { key, value: JSON.parse(raw) as unknown };
  cache.set(locator, loaded);
  return loaded;
}

async function inputsOf(
  docs: DocStore,
  migration: PluginMigrationDeclaration,
  cache: Map<string, LoadedDocument>,
): Promise<
  | { readonly ok: true; readonly sources: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly sourceId: string }
> {
  const sources: Record<string, unknown> = {};
  for (const source of migration.legacySources) {
    const document = await documentOf(docs, source.locator, cache);
    const selected: Record<string, unknown> = {};
    let missing = document === undefined;
    if (document !== undefined) {
      for (const selector of source.selectors) {
        const value = valueAt(document.value, selector);
        if (value === MISSING) {
          missing = true;
        } else {
          selected[selector] = structuredClone(value);
        }
      }
    }
    if (missing && source.required) {
      return { ok: false, sourceId: source.id };
    }
    sources[source.id] = Object.freeze(selected);
  }
  return { ok: true, sources: Object.freeze(sources) };
}

const receiptKey = (pluginId: string): string => `migrations/${pluginKeyOf(pluginId)}/receipt.json`;
const journalKey = (pluginId: string): string => `migrations/${pluginKeyOf(pluginId)}/journal.json`;

async function applyWrites(
  docs: DocStore,
  plan: PluginMigrationPlan,
  cache: Map<string, LoadedDocument>,
): Promise<void> {
  const changed = new Map<string, LoadedDocument>();
  for (const write of plan.writes) {
    const loaded =
      changed.get(write.target.locator) ?? (await documentOf(docs, write.target.locator, cache));
    const key = loaded?.key ?? docKeyOf(write.target.locator);
    if (key === undefined) {
      throw new TypeError(`迁移目标定位符不受支持：${write.target.locator}。`);
    }
    const next = {
      key,
      value: setAt(loaded?.value ?? {}, write.target.selector, write.value),
    };
    changed.set(write.target.locator, next);
  }
  for (const [locator, document] of changed) {
    await docs.write(document.key, JSON.stringify(document.value, null, 2));
    cache.set(locator, document);
  }
}

async function applyCleanup(
  docs: DocStore,
  migration: PluginMigrationDeclaration,
  plan: PluginMigrationPlan,
  cache: Map<string, LoadedDocument>,
): Promise<void> {
  for (const cleanup of plan.cleanup) {
    const source = migration.legacySources.find((one) => one.id === cleanup.sourceId)!;
    const document = await documentOf(docs, source.locator, cache);
    if (cleanup.selector === '') {
      const key = document?.key ?? docKeyOf(source.locator);
      if (key === undefined) {
        throw new TypeError(`迁移清理定位符不受支持：${source.locator}。`);
      }
      await docs.delete(key);
      cache.delete(source.locator);
      continue;
    }
    if (document === undefined) {
      continue;
    }
    const next = deleteAt(document.value, cleanup.selector);
    if (!next.changed) {
      continue;
    }
    await docs.write(document.key, JSON.stringify(next.value, null, 2));
    cache.set(source.locator, { key: document.key, value: next.value });
  }
}

async function readObject(
  docs: DocStore,
  key: string,
): Promise<Record<string, unknown> | undefined> {
  const raw = await docs.read(key);
  if (raw === null) {
    return undefined;
  }
  const value = JSON.parse(raw) as unknown;
  if (!plainRecord(value)) {
    throw new TypeError(`迁移状态文档格式无效：${key}。`);
  }
  return value;
}

async function journalOf(
  docs: DocStore,
  entry: PluginRuntimeCatalogEntry,
): Promise<MigrationJournal | undefined> {
  const value = await readObject(docs, journalKey(entry.manifest.id));
  if (value === undefined || value.pluginVersion !== entry.manifest.version) {
    return undefined;
  }
  if (
    value.version !== 1 ||
    value.pluginId !== entry.manifest.id ||
    typeof value.inputDigest !== 'string' ||
    typeof value.planDigest !== 'string' ||
    digestOf(value.plan) !== value.planDigest
  ) {
    throw new TypeError('迁移 journal 校验失败。');
  }
  return value as unknown as MigrationJournal;
}

async function executePlan(
  docs: DocStore,
  entry: PluginRuntimeCatalogEntry,
  journal: MigrationJournal,
): Promise<void> {
  const migration = entry.manifest.migration!;
  const checked = validPlan(migration, journal.plan);
  if (!checked.ok) {
    throw new TypeError(checked.reason);
  }
  const cache = new Map<string, LoadedDocument>();
  await applyWrites(docs, journal.plan, cache);
  await applyCleanup(docs, migration, journal.plan, cache);
  const receipt = { ...journal } as Record<string, unknown>;
  Reflect.deleteProperty(receipt, 'plan');
  await docs.write(receiptKey(entry.manifest.id), JSON.stringify(receipt));
}

async function runOne(
  docs: DocStore,
  entry: PluginRuntimeCatalogEntry,
): Promise<PluginMigrationReport> {
  const migration = entry.manifest.migration;
  if (migration === undefined || entry.loadMigration === undefined) {
    return { pluginId: entry.manifest.id, state: 'skipped' };
  }
  try {
    const previous = await readObject(docs, receiptKey(entry.manifest.id));
    if (
      previous?.pluginId === entry.manifest.id &&
      previous.pluginVersion === entry.manifest.version
    ) {
      return { pluginId: entry.manifest.id, state: 'complete' };
    }
    const resumed = await journalOf(docs, entry);
    if (resumed !== undefined) {
      await executePlan(docs, entry, resumed);
      return { pluginId: entry.manifest.id, state: 'complete' };
    }
    const cache = new Map<string, LoadedDocument>();
    const input = await inputsOf(docs, migration, cache);
    if (!input.ok) {
      return {
        pluginId: entry.manifest.id,
        state: 'pending',
        code: 'MIGRATION_SOURCE_MISSING',
        reason: `必需旧来源 ${input.sourceId} 不存在。`,
      };
    }
    const inputDigest = digestOf(input.sources);
    if (previous?.inputDigest === inputDigest) {
      return { pluginId: entry.manifest.id, state: 'complete' };
    }
    const module = await entry.loadMigration();
    const plan = await module.migrate({ sources: input.sources });
    const checked = validPlan(migration, plan);
    if (!checked.ok) {
      return { pluginId: entry.manifest.id, state: 'failed', ...checked };
    }
    const journal: MigrationJournal = {
      version: 1,
      pluginId: entry.manifest.id,
      pluginVersion: entry.manifest.version,
      inputDigest,
      planDigest: digestOf(plan),
      plan,
    };
    await docs.write(journalKey(entry.manifest.id), JSON.stringify(journal));
    await executePlan(docs, entry, journal);
    return { pluginId: entry.manifest.id, state: 'complete' };
  } catch (error) {
    return {
      pluginId: entry.manifest.id,
      state: 'failed',
      code: 'MIGRATION_FAILED',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 在配置的跨进程写锁内顺序执行受信插件迁移；具体字段解释始终留在插件入口。 */
export async function runPluginMigrations(
  docs: DocStore,
  catalog: readonly PluginRuntimeCatalogEntry[],
  options: PluginMigrationCoordinatorOptions = {},
): Promise<readonly PluginMigrationReport[]> {
  const task = async () => {
    const eligible = catalog.filter(
      (entry) => entry.source === 'bundled' || options.allowInstalled?.(entry) === true,
    );
    const reports: PluginMigrationReport[] = [];
    for (const entry of eligible) {
      reports.push(await runOne(docs, entry));
    }
    return Object.freeze(reports);
  };
  return docs.runExclusive === undefined ? task() : docs.runExclusive(SYSTEM_CONFIG_KEY, task);
}

export function migrationBlocksOf(
  reports: readonly PluginMigrationReport[],
): readonly PluginPreActivationBlock[] {
  return reports.flatMap((report) =>
    report.state === 'pending' || report.state === 'failed'
      ? [
          {
            pluginId: report.pluginId,
            state:
              report.state === 'pending' ? ('migration-pending' as const) : ('failed' as const),
            code: report.code ?? 'MIGRATION_FAILED',
            reason: report.reason ?? '插件迁移未完成。',
          },
        ]
      : [],
  );
}
