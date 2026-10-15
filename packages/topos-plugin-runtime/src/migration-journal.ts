import { createHash } from 'node:crypto';

import {
  parsePluginMigrationDeclaration,
  pluginKeyOf,
  type PluginMigrationDeclaration,
} from '@topos/plugin-contract';
import type { DocStore } from '@topos/core';
import type { PluginMigrationPlan } from '@topos/plugin-node-api';

export interface MigrationJournal {
  readonly version: 1;
  readonly pluginId: string;
  readonly pluginVersion: string;
  readonly declaration?: PluginMigrationDeclaration;
  readonly declarationDigest?: string;
  readonly inputDigest: string;
  readonly planDigest: string;
  readonly plan: PluginMigrationPlan;
}

export type JournalResume = readonly [MigrationJournal, 'current' | 'stale' | 'legacy'];

export const digestOf = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export const receiptKey = (pluginId: string): string =>
  `migrations/${pluginKeyOf(pluginId)}/receipt.json`;

export const journalKey = (pluginId: string): string =>
  `migrations/${pluginKeyOf(pluginId)}/journal.json`;

function plainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function readMigrationState(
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

export async function resumableJournalOf(
  docs: DocStore,
  plugin: { readonly id: string; readonly version: string },
  declarationDigest: string,
): Promise<JournalResume | undefined> {
  const value = await readMigrationState(docs, journalKey(plugin.id));
  if (value === undefined || value.pluginVersion !== plugin.version) {
    return undefined;
  }
  if (
    value.version !== 1 ||
    value.pluginId !== plugin.id ||
    typeof value.inputDigest !== 'string' ||
    typeof value.planDigest !== 'string' ||
    (value.declarationDigest !== undefined && typeof value.declarationDigest !== 'string') ||
    digestOf(value.plan) !== value.planDigest
  ) {
    throw new TypeError('迁移 journal 校验失败。');
  }
  if ((value.declaration === undefined) !== (value.declarationDigest === undefined)) {
    throw new TypeError('迁移 journal 的声明快照与摘要必须成对出现。');
  }
  let declaration: PluginMigrationDeclaration | undefined;
  try {
    declaration = parsePluginMigrationDeclaration(value.declaration);
  } catch (error) {
    throw new TypeError('迁移 journal 的声明快照格式无效。', { cause: error });
  }
  if (value.declaration !== undefined && declaration === undefined) {
    throw new TypeError('迁移 journal 的声明快照格式无效。');
  }
  if (declaration !== undefined && digestOf(value.declaration) !== value.declarationDigest) {
    throw new TypeError('迁移 journal 的声明摘要与快照不一致。');
  }
  const journal = value as unknown as MigrationJournal;
  if (journal.declarationDigest === undefined) {
    return [journal, 'legacy'];
  }
  return [journal, journal.declarationDigest === declarationDigest ? 'current' : 'stale'];
}

export function receiptCompletesJournal(
  receipt: Readonly<Record<string, unknown>> | undefined,
  journal: MigrationJournal,
): boolean {
  return (
    receipt?.version === journal.version &&
    receipt.pluginId === journal.pluginId &&
    receipt.pluginVersion === journal.pluginVersion &&
    receipt.declarationDigest === journal.declarationDigest &&
    receipt.inputDigest === journal.inputDigest &&
    receipt.planDigest === journal.planDigest
  );
}
