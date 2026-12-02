import { lstat, mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import type { DocStore } from '@topos/core';
import { pluginKeyOf } from '@topos/plugin-contract';

export const INSTALLATION_PHASES = [
  'queued',
  'superseded',
  'removed',
  'inspecting',
  'preview-ready',
  'prepared',
  'committed',
  'cancelled',
  'rejected',
  'rolled-back',
  'recovery-required',
] as const;
export type PluginInstallationPhase = (typeof INSTALLATION_PHASES)[number];
export interface PluginInstallationRecord {
  readonly schemaVersion: 1;
  readonly operationId: string;
  readonly ownerUserId: string;
  readonly source: 'local';
  readonly phase: PluginInstallationPhase;
  readonly pluginId: string;
  readonly title: string;
  readonly version: string;
  readonly digest: string;
  readonly directoryRevision: string;
  readonly action?: 'upgrade' | 'uninstall';
  readonly previousOperationId?: string;
  readonly previousDigest?: string;
  readonly createdAt: number;
  readonly confirmedAt?: number;
  readonly installedAt?: number;
}

export class PluginInstallationError extends Error {
  constructor(readonly code: string) {
    super('插件安装未完成，请重新检查插件目录；仍无法继续时请重新启动应用并查看本地诊断。');
    this.name = 'PluginInstallationError';
  }
}

const PREFIX = 'plugin-management/transactions';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

function assertRecord(value: unknown): asserts value is PluginInstallationRecord {
  if (typeof value !== 'object' || value === null) {
    throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_INVALID');
  }
  const row = value as Record<string, unknown>;
  const strings = [
    'operationId',
    'ownerUserId',
    'phase',
    'pluginId',
    'title',
    'version',
    'digest',
    'directoryRevision',
  ];
  if (
    row.schemaVersion !== 1 ||
    row.source !== 'local' ||
    strings.some((key) => typeof row[key] !== 'string') ||
    !UUID.test(String(row.operationId)) ||
    !INSTALLATION_PHASES.includes(row.phase as PluginInstallationPhase) ||
    !Number.isFinite(row.createdAt)
  ) {
    throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_INVALID');
  }
  if (
    row.action !== undefined &&
    (!['upgrade', 'uninstall'].includes(String(row.action)) ||
      typeof row.previousOperationId !== 'string' ||
      !UUID.test(row.previousOperationId) ||
      !/^sha256:[a-f0-9]{64}$/u.test(String(row.previousDigest)))
  ) {
    throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_INVALID');
  }
  if (row.phase === 'prepared' || row.phase === 'committed' || row.phase === 'queued') {
    if (
      row.pluginId === '' ||
      !Number.isFinite(row.confirmedAt) ||
      !/^sha256:[a-f0-9]{64}$/u.test(String(row.digest))
    ) {
      throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_INVALID');
    }
  }
}

export async function readInstallationRecords(docs: DocStore): Promise<PluginInstallationRecord[]> {
  const rows: PluginInstallationRecord[] = [];
  for (const key of await docs.list(PREFIX)) {
    const raw = await docs.read(key);
    if (raw === null) {
      throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_MISSING');
    }
    const row: unknown = JSON.parse(raw);
    assertRecord(row);
    if (key !== `${PREFIX}/${row.operationId}.json`) {
      throw new PluginInstallationError('PLUGIN_INSTALL_RECORD_INVALID');
    }
    rows.push(row);
  }
  return rows;
}

export async function writeInstallationRecord(
  docs: DocStore,
  record: PluginInstallationRecord,
): Promise<void> {
  assertRecord(record);
  await docs.write(`${PREFIX}/${record.operationId}.json`, JSON.stringify(record));
}

/** 沿用 DocStore 的可恢复跨进程租约，不另造文件锁或墙钟等待。 */
export async function withPluginInstallationLock<T>(
  docs: DocStore,
  task: () => Promise<T>,
): Promise<T> {
  if (docs.runExclusive === undefined) {
    throw new PluginInstallationError('PLUGIN_INSTALL_LOCK_UNAVAILABLE');
  }
  return docs.runExclusive('plugin-management/installation-lock', task);
}

export async function ensureInstallationRoot(root: string): Promise<void> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory()) {
    throw new PluginInstallationError('PLUGIN_INSTALL_ROOT_INVALID');
  }
}

export function installationPaths(root: string, record: PluginInstallationRecord) {
  assertRecord(record);
  return {
    staging: path.join(root, `.staging-${record.operationId}`),
    quarantine: path.join(root, `.rollback-${record.operationId}`),
    target: path.join(
      root,
      record.pluginId === '' ? `.unused-${record.operationId}` : pluginKeyOf(record.pluginId),
    ),
  };
}

/** 目录同步由发布方显式执行；系统不支持时拒绝声称具有掉电持久性。 */
export async function syncPluginDirectory(dir: string): Promise<void> {
  const handle = await open(dir, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
