import type { ExpertName, ExpertSource, LoadedExpertPackage } from '@topos/core';
import type { PluginExpertPackageProjectionContribution } from '@topos/plugin-node-api';

import type { OwnedPluginContribution } from './contribution-registry.js';
import {
  assertPluginContributionGenerationActive,
  type PluginContributionGenerationSnapshot,
} from './contribution-generation-snapshot.js';

export type PluginExpertGenerationErrorCode =
  | 'PLUGIN_EXPERT_CONTRIBUTION_INVALID'
  | 'PLUGIN_EXPERT_SHADOWED'
  | 'DUPLICATE_EXPERT_PACKAGE_PROJECTION';

export class PluginExpertGenerationError extends Error {
  readonly code: PluginExpertGenerationErrorCode;

  constructor(code: PluginExpertGenerationErrorCode, message: string) {
    super(message);
    this.name = 'PluginExpertGenerationError';
    this.code = code;
  }
}

export interface MaterializedPluginExpertGeneration {
  readonly experts: ExpertSource;
  projectExpertPackage(
    expertPackage: LoadedExpertPackage,
    base?: Readonly<Record<string, unknown>>,
  ): Promise<Readonly<Record<string, unknown>>>;
}

function objectOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function expertSourceOf(record: OwnedPluginContribution): ExpertSource {
  const value = objectOf(record.value);
  if (typeof value?.list !== 'function' || typeof value.load !== 'function') {
    throw new PluginExpertGenerationError(
      'PLUGIN_EXPERT_CONTRIBUTION_INVALID',
      `插件 ${record.plugin.id} 的专家贡献 ${record.id} 必须提供 list() 与 load()。`,
    );
  }
  return record.value as ExpertSource;
}

function projectorOf(
  record: OwnedPluginContribution,
): PluginExpertPackageProjectionContribution | undefined {
  const value = objectOf(record.value);
  return typeof value?.project === 'function'
    ? (record.value as PluginExpertPackageProjectionContribution)
    : undefined;
}

async function invokeGuarded<T>(
  snapshot: PluginContributionGenerationSnapshot,
  record: OwnedPluginContribution,
  invoke: () => T | Promise<T>,
): Promise<T> {
  const assertCurrent = () =>
    assertPluginContributionGenerationActive(snapshot.registry, record.plugin, record);
  assertCurrent();
  try {
    const value = await invoke();
    assertCurrent();
    return value;
  } catch (error) {
    assertCurrent();
    throw error;
  }
}

function shadowed(name: ExpertName, owners: readonly string[]): PluginExpertGenerationError {
  return new PluginExpertGenerationError(
    'PLUGIN_EXPERT_SHADOWED',
    `插件专家重名 ${name}：${owners.join(' 与 ')}。`,
  );
}

function assertExpertNames(value: readonly ExpertName[], record: OwnedPluginContribution) {
  if (!Array.isArray(value) || value.some((name) => typeof name !== 'string' || name === '')) {
    throw new PluginExpertGenerationError(
      'PLUGIN_EXPERT_CONTRIBUTION_INVALID',
      `插件 ${record.plugin.id} 的专家贡献 ${record.id} 返回了非法名称。`,
    );
  }
  return value;
}

function expertLayer(
  snapshot: PluginContributionGenerationSnapshot,
  records: readonly OwnedPluginContribution[],
): ExpertSource {
  const sources = records.map((record) => ({ record, source: expertSourceOf(record) }));
  return Object.freeze({
    async list(): Promise<readonly ExpertName[]> {
      const owners = new Map<ExpertName, string>();
      for (const { record, source } of sources) {
        const names = assertExpertNames(
          await invokeGuarded(snapshot, record, () => source.list()),
          record,
        );
        for (const name of names) {
          const owner = owners.get(name);
          if (owner !== undefined && owner !== record.plugin.id) {
            throw shadowed(name, [owner, record.plugin.id]);
          }
          owners.set(name, record.plugin.id);
        }
      }
      return Object.freeze([...owners.keys()].sort((left, right) => left.localeCompare(right)));
    },
    async load(name: ExpertName): Promise<string | null> {
      const found = new Map<string, string>();
      for (const { record, source } of sources) {
        const value = await invokeGuarded(snapshot, record, () => source.load(name));
        if (value !== null && typeof value !== 'string') {
          throw new PluginExpertGenerationError(
            'PLUGIN_EXPERT_CONTRIBUTION_INVALID',
            `插件 ${record.plugin.id} 的专家贡献 ${record.id} 返回了非法正文。`,
          );
        }
        if (value !== null && !found.has(record.plugin.id)) {
          found.set(record.plugin.id, value);
        }
      }
      if (found.size > 1) {
        throw shadowed(name, [...found.keys()]);
      }
      return found.values().next().value ?? null;
    },
  });
}

async function projectExpertPackage(
  snapshot: PluginContributionGenerationSnapshot,
  records: readonly OwnedPluginContribution[],
  expertPackage: LoadedExpertPackage,
  base: Readonly<Record<string, unknown>>,
): Promise<Readonly<Record<string, unknown>>> {
  const projection: Record<string, unknown> = { ...base };
  const owners = new Map(Object.keys(base).map((field) => [field, 'platform']));
  for (const record of records) {
    const projector = projectorOf(record);
    if (projector === undefined) {
      continue;
    }
    const projected = await invokeGuarded(snapshot, record, () => projector.project(expertPackage));
    for (const [field, value] of Object.entries(projected)) {
      const owner = owners.get(field);
      if (owner !== undefined) {
        throw new PluginExpertGenerationError(
          'DUPLICATE_EXPERT_PACKAGE_PROJECTION',
          `DUPLICATE_EXPERT_PACKAGE_PROJECTION：${field} 同时由 ${owner} 与 ${record.plugin.id} 提供`,
        );
      }
      owners.set(field, record.plugin.id);
      projection[field] = value;
    }
  }
  return Object.freeze(projection);
}

/** 专家来源与专家包字段只从调用方捕获的同一 frozen generation 读取。 */
export function materializePluginExpertGeneration(
  snapshot: PluginContributionGenerationSnapshot,
): MaterializedPluginExpertGeneration {
  const expertRecords = snapshot.registry?.list('expert') ?? [];
  const packageRecords = snapshot.registry?.list('expert-package-projection') ?? [];
  return Object.freeze({
    experts: expertLayer(snapshot, expertRecords),
    projectExpertPackage(
      expertPackage: LoadedExpertPackage,
      base: Readonly<Record<string, unknown>> = {},
    ) {
      return projectExpertPackage(snapshot, packageRecords, expertPackage, base);
    },
  });
}
