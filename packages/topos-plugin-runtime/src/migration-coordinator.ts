import { createHash } from 'node:crypto';

import { pluginKeyOf, type PluginMigrationDeclaration } from '@topos/plugin-contract';
import { SYSTEM_CONFIG_KEY, type DocStore } from '@topos/core';
import type { PluginMigrationPlan } from '@topos/plugin-node-api';

import type { PluginPreActivationBlock, PluginRuntimeCatalogEntry } from './host-runtime.js';

const MISSING = Symbol('missing');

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

interface LoadedDocument {
  readonly key: string;
  readonly value: unknown;
}

function digestOf(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function docKeyOf(locator: string): string | undefined {
  if (!locator.startsWith('doc:')) {
    return undefined;
  }
  const key = locator.slice('doc:'.length);
  return key === SYSTEM_CONFIG_KEY ? SYSTEM_CONFIG_KEY : key;
}

function pointerSegments(pointer: string): readonly string[] {
  if (pointer === '') {
    return [];
  }
  if (!pointer.startsWith('/')) {
    throw new TypeError(`JSON Pointer 必须为空或以 / 开头：${pointer}`);
  }
  return pointer
    .slice(1)
    .split('/')
    .map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function valueAt(root: unknown, pointer: string): unknown | typeof MISSING {
  let current = root;
  for (const segment of pointerSegments(pointer)) {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return MISSING;
      }
      current = current[index];
      continue;
    }
    if (typeof current !== 'object' || current === null || !(segment in current)) {
      return MISSING;
    }
    current = (current as Record<string, unknown>)[segment];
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
    const next = current[segment];
    if (typeof next === 'object' && next !== null && !Array.isArray(next)) {
      current = next as Record<string, unknown>;
    } else {
      const created: Record<string, unknown> = {};
      current[segment] = created;
      current = created;
    }
  }
  current[segments.at(-1)!] = value;
  return cloned;
}

function targetDeclared(
  migration: PluginMigrationDeclaration,
  locator: string,
  selector: string,
): boolean {
  return migration.targets.some(
    (target) =>
      target.locator === locator &&
      target.selectors.some(
        (prefix) => selector === prefix || prefix === '' || selector.startsWith(`${prefix}/`),
      ),
  );
}

function validPlan(
  migration: PluginMigrationDeclaration,
  plan: PluginMigrationPlan,
): { readonly ok: true } | { readonly ok: false; readonly code: string; readonly reason: string } {
  if (
    !Array.isArray(plan.writes) ||
    !Array.isArray(plan.secretWrites) ||
    !Array.isArray(plan.cleanup)
  ) {
    return { ok: false, code: 'MIGRATION_PLAN_INVALID', reason: '迁移计划三张清单不完整。' };
  }
  if (plan.secretWrites.length > 0) {
    return {
      ok: false,
      code: 'MIGRATION_SECRET_UNSUPPORTED',
      reason: '凭据迁移必须等待通用凭据库接入，不能写入普通文档。',
    };
  }
  const undeclared = plan.writes.find(
    (write) => !targetDeclared(migration, write.target.locator, write.target.selector),
  );
  if (undeclared !== undefined) {
    return {
      ok: false,
      code: 'MIGRATION_TARGET_UNDECLARED',
      reason: `迁移计划写入了未声明目标 ${undeclared.target.locator}${undeclared.target.selector}。`,
    };
  }
  const invalidCleanup = plan.cleanup.find((cleanup) => {
    const source = migration.legacySources.find((one) => one.id === cleanup.sourceId);
    return source === undefined || !source.selectors.includes(cleanup.selector);
  });
  return invalidCleanup === undefined
    ? { ok: true }
    : {
        ok: false,
        code: 'MIGRATION_CLEANUP_UNDECLARED',
        reason: `迁移计划清理了未声明来源 ${invalidCleanup.sourceId}${invalidCleanup.selector}。`,
      };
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

function receiptKey(pluginId: string): string {
  return `migrations/${pluginKeyOf(pluginId)}/receipt.json`;
}

async function applyPlan(
  docs: DocStore,
  plan: PluginMigrationPlan,
  cache: Map<string, LoadedDocument>,
): Promise<void> {
  const changed = new Map<string, LoadedDocument>();
  for (const write of plan.writes) {
    const current = changed.get(write.target.locator) ?? cache.get(write.target.locator);
    if (current === undefined) {
      throw new TypeError(`迁移目标文档不存在：${write.target.locator}。`);
    }
    const next = {
      key: current.key,
      value: setAt(current.value, write.target.selector, write.value),
    };
    changed.set(write.target.locator, next);
    cache.set(write.target.locator, next);
  }
  for (const document of changed.values()) {
    await docs.write(document.key, JSON.stringify(document.value, null, 2));
  }
}

async function runOne(
  docs: DocStore,
  entry: PluginRuntimeCatalogEntry,
): Promise<PluginMigrationReport> {
  const migration = entry.manifest.migration;
  if (migration === undefined || entry.loadMigration === undefined) {
    return { pluginId: entry.manifest.id, state: 'skipped' };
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
  const previous = await docs.read(receiptKey(entry.manifest.id));
  if (previous !== null) {
    const receipt = JSON.parse(previous) as { inputDigest?: unknown };
    if (receipt.inputDigest === inputDigest) {
      return { pluginId: entry.manifest.id, state: 'complete' };
    }
  }
  try {
    const module = await entry.loadMigration();
    const plan = await module.migrate({ sources: input.sources });
    const checked = validPlan(migration, plan);
    if (!checked.ok) {
      return { pluginId: entry.manifest.id, state: 'failed', ...checked };
    }
    await applyPlan(docs, plan, cache);
    await docs.write(
      receiptKey(entry.manifest.id),
      JSON.stringify({
        version: 1,
        pluginId: entry.manifest.id,
        inputDigest,
        planDigest: digestOf(plan),
      }),
    );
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
