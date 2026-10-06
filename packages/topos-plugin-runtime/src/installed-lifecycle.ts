import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { PluginState } from '@topos/plugin-contract';

import type { InstalledPluginCandidate } from './candidate-pipeline.js';
import { verifyInstalledDependencyClosure } from './installed-dependency-closure.js';
import {
  parseInstalledObjectSeal,
  type InstalledObjectTarget,
  type InstalledSealedObjectReference,
} from './installed-object-format.js';

export interface InstalledLifecyclePersistence {
  read(): Promise<string | undefined>;
  write(source: string): Promise<void>;
  runExclusive<T>(action: () => Promise<T>): Promise<T>;
}

export interface InstalledLifecycleRequest {
  readonly pluginId: string;
  readonly expectedRevision: number;
}

export interface InstalledLifecycleApproveRequest extends InstalledLifecycleRequest {
  readonly expectedDigest: string;
}

export interface InstalledLifecycleSnapshotRecord {
  readonly pluginId: string;
  readonly objectDigest: string;
  readonly rootPackageDigest: string;
  readonly approved: boolean;
  readonly desiredEnabled: boolean;
  readonly removed: boolean;
  readonly recoveryHeld: boolean;
  readonly objectState: 'verified' | 'invalid';
}

export interface InstalledLifecycleSnapshot {
  readonly revision: number;
  readonly records: readonly InstalledLifecycleSnapshotRecord[];
}

export interface InstalledLifecycleVerdict {
  readonly state: PluginState;
  readonly code?: string;
  readonly reason?: string;
}

export type InstalledLifecycleObjectReference = InstalledSealedObjectReference;

export interface InstalledPluginLifecycle {
  snapshot(): InstalledLifecycleSnapshot;
  verdictOf(
    pluginId: string,
    sealedObject?: InstalledLifecycleObjectReference,
  ): InstalledLifecycleVerdict | undefined;
  approve(request: InstalledLifecycleApproveRequest): Promise<InstalledLifecycleSnapshot>;
  enable(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot>;
  disable(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot>;
  revoke(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot>;
  remove(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot>;
}

export interface InstalledLifecycleOptions {
  readonly persistence: InstalledLifecyclePersistence;
  readonly objectsRoot: string;
}

export class InstalledLifecycleError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'InstalledLifecycleError';
  }
}

interface StoredRecord extends InstalledSealedObjectReference {
  readonly pluginId: string;
  readonly approved: boolean;
  readonly desiredEnabled: boolean;
  readonly removed: boolean;
  readonly recoveryHeld: boolean;
}

interface StoredDocument {
  readonly version: 1;
  readonly revision: number;
  readonly plugins: readonly StoredRecord[];
}

interface RuntimeRecord extends StoredRecord {
  readonly objectState: 'verified' | 'invalid';
}

const digestPattern = /^sha256:[0-9a-f]{64}$/u;

function lifecycleError(code: string, message: string): InstalledLifecycleError {
  return new InstalledLifecycleError(code, message);
}

function recordOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', `${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  name: string,
): void {
  const actual = Object.keys(value).sort();
  const allowed = [...expected].sort();
  if (actual.length !== allowed.length || actual.some((key, index) => key !== allowed[index])) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', `${name} 字段不完整。`);
  }
}

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '' || value.includes('\0')) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', `${name} 不是有效字符串。`);
  }
  return value;
}

function digestOf(value: unknown, name: string): string {
  const digest = stringOf(value, name);
  if (!digestPattern.test(digest)) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', `${name} 不是有效摘要。`);
  }
  return digest;
}

function booleanOf(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', `${name} 不是布尔值。`);
  }
  return value;
}

function targetOf(value: unknown): InstalledObjectTarget {
  const target = recordOf(value, 'target');
  exactKeys(target, ['platform', 'arch', 'nodeVersion', 'modulesAbi'], 'target');
  return Object.freeze({
    platform: stringOf(target.platform, 'target.platform'),
    arch: stringOf(target.arch, 'target.arch'),
    nodeVersion: stringOf(target.nodeVersion, 'target.nodeVersion'),
    modulesAbi: stringOf(target.modulesAbi, 'target.modulesAbi'),
  });
}

function storedRecordOf(value: unknown, index: number): StoredRecord {
  const record = recordOf(value, `plugins[${index}]`);
  exactKeys(
    record,
    [
      'pluginId',
      'objectDigest',
      'rootPackageDigest',
      'closureDigest',
      'resolutionReceiptDigest',
      'target',
      'approved',
      'desiredEnabled',
      'removed',
      'recoveryHeld',
    ],
    `plugins[${index}]`,
  );
  return Object.freeze({
    pluginId: stringOf(record.pluginId, `plugins[${index}].pluginId`),
    objectDigest: digestOf(record.objectDigest, `plugins[${index}].objectDigest`),
    rootPackageDigest: digestOf(record.rootPackageDigest, `plugins[${index}].rootPackageDigest`),
    closureDigest: digestOf(record.closureDigest, `plugins[${index}].closureDigest`),
    resolutionReceiptDigest: digestOf(
      record.resolutionReceiptDigest,
      `plugins[${index}].resolutionReceiptDigest`,
    ),
    target: targetOf(record.target),
    approved: booleanOf(record.approved, `plugins[${index}].approved`),
    desiredEnabled: booleanOf(record.desiredEnabled, `plugins[${index}].desiredEnabled`),
    removed: booleanOf(record.removed, `plugins[${index}].removed`),
    recoveryHeld: booleanOf(record.recoveryHeld, `plugins[${index}].recoveryHeld`),
  });
}

function parseDocument(source: string | undefined): StoredDocument {
  if (source === undefined) {
    return Object.freeze({ version: 1, revision: 0, plugins: Object.freeze([]) });
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(source);
  } catch {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', '生命周期文档不是有效 JSON。');
  }
  const document = recordOf(decoded, 'document');
  exactKeys(document, ['version', 'revision', 'plugins'], 'document');
  if (
    document.version !== 1 ||
    !Number.isSafeInteger(document.revision) ||
    (document.revision as number) < 0
  ) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', '生命周期文档版本或 revision 无效。');
  }
  if (!Array.isArray(document.plugins)) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', '生命周期 plugins 必须是数组。');
  }
  const plugins = document.plugins.map(storedRecordOf);
  const ids = plugins.map((record) => record.pluginId);
  if (ids.some((id, index) => index > 0 && id <= ids[index - 1]!)) {
    throw lifecycleError('PLUGIN_LIFECYCLE_DOCUMENT_INVALID', '生命周期记录必须排序且唯一。');
  }
  const result = Object.freeze({
    version: 1 as const,
    revision: document.revision as number,
    plugins: Object.freeze(plugins),
  });
  if (JSON.stringify(result) !== source) {
    throw lifecycleError(
      'PLUGIN_LIFECYCLE_DOCUMENT_INVALID',
      '生命周期文档字节不是 canonical 格式。',
    );
  }
  return result;
}

function objectRootOf(objectsRoot: string, objectDigest: string): string {
  return path.join(objectsRoot, 'sha256', objectDigest.slice('sha256:'.length));
}

async function verifyReference(
  objectsRoot: string,
  reference: InstalledSealedObjectReference,
): Promise<boolean> {
  try {
    const objectRoot = objectRootOf(objectsRoot, reference.objectDigest);
    const seal = parseInstalledObjectSeal(
      await readFile(path.join(objectRoot, 'COMMITTED.json'), 'utf8'),
    );
    if (
      seal.version !== 2 ||
      seal.objectDigest !== reference.objectDigest ||
      seal.rootPackageDigest !== reference.rootPackageDigest ||
      seal.closureDigest !== reference.closureDigest ||
      seal.resolutionReceiptDigest !== reference.resolutionReceiptDigest ||
      JSON.stringify(seal.target) !== JSON.stringify(reference.target)
    ) {
      return false;
    }
    await verifyInstalledDependencyClosure(objectRoot, seal);
    return true;
  } catch {
    return false;
  }
}

function snapshotOf(
  revision: number,
  records: readonly RuntimeRecord[],
): InstalledLifecycleSnapshot {
  return Object.freeze({
    revision,
    records: Object.freeze(
      records.map((record) =>
        Object.freeze({
          pluginId: record.pluginId,
          objectDigest: record.objectDigest,
          rootPackageDigest: record.rootPackageDigest,
          approved: record.approved,
          desiredEnabled: record.desiredEnabled,
          removed: record.removed,
          recoveryHeld: record.recoveryHeld,
          objectState: record.objectState,
        }),
      ),
    ),
  });
}

function storedOf(record: RuntimeRecord): StoredRecord {
  const { objectState, ...stored } = record;
  void objectState;
  return Object.freeze(stored);
}

async function runtimeRecordsOf(
  document: StoredDocument,
  objectsRoot: string,
): Promise<readonly RuntimeRecord[]> {
  return Object.freeze(
    await Promise.all(
      document.plugins.map(async (record) =>
        Object.freeze({
          ...record,
          objectState: (await verifyReference(objectsRoot, record)) ? 'verified' : 'invalid',
        }),
      ),
    ),
  );
}

function sameReference(
  record: RuntimeRecord,
  sealedObject: InstalledLifecycleObjectReference,
): boolean {
  return (
    record.objectDigest === sealedObject.objectDigest &&
    record.rootPackageDigest === sealedObject.rootPackageDigest &&
    record.closureDigest === sealedObject.closureDigest &&
    record.resolutionReceiptDigest === sealedObject.resolutionReceiptDigest &&
    JSON.stringify(record.target) === JSON.stringify(sealedObject.target)
  );
}

function verdictOf(
  record: RuntimeRecord | undefined,
  sealedObject?: InstalledLifecycleObjectReference,
): InstalledLifecycleVerdict | undefined {
  if (record === undefined) {
    return undefined;
  }
  if (sealedObject !== undefined && !sameReference(record, sealedObject)) {
    return {
      state: 'approval-required',
      code: 'PLUGIN_APPROVAL_REQUIRED',
      reason: '用户安装的插件必须先批准当前内容摘要，才能执行任何入口。',
    };
  }
  if (record.removed) {
    return { state: 'unavailable', code: 'PLUGIN_REMOVED', reason: '插件安装引用已移除。' };
  }
  if (record.objectState === 'invalid') {
    return {
      state: 'unavailable',
      code: 'PLUGIN_LIFECYCLE_OBJECT_INVALID',
      reason: '已封存插件对象无法通过完整性校验。',
    };
  }
  if (!record.approved) {
    return {
      state: 'approval-required',
      code: 'PLUGIN_APPROVAL_REQUIRED',
      reason: '用户安装的插件必须先批准当前内容摘要，才能执行任何入口。',
    };
  }
  if (!record.desiredEnabled) {
    return { state: 'disabled' };
  }
  return {
    state: 'unavailable',
    code: 'PLUGIN_INSTALLED_EXECUTOR_UNAVAILABLE',
    reason: '用户安装插件尚未建立受控执行器，不能执行行为入口。',
  };
}

class InstalledLifecycleCoordinator implements InstalledPluginLifecycle {
  #revision: number;
  #records: readonly RuntimeRecord[];
  readonly #candidates: ReadonlyMap<string, InstalledPluginCandidate>;

  private constructor(
    readonly options: InstalledLifecycleOptions,
    candidates: readonly InstalledPluginCandidate[],
    document: StoredDocument,
    records: readonly RuntimeRecord[],
  ) {
    this.#revision = document.revision;
    this.#records = records;
    this.#candidates = new Map(candidates.map((candidate) => [candidate.manifest.id, candidate]));
  }

  static async create(
    options: InstalledLifecycleOptions,
    candidates: readonly InstalledPluginCandidate[],
  ): Promise<InstalledLifecycleCoordinator> {
    const document = parseDocument(await options.persistence.read());
    return new InstalledLifecycleCoordinator(
      options,
      candidates,
      document,
      await runtimeRecordsOf(document, options.objectsRoot),
    );
  }

  snapshot(): InstalledLifecycleSnapshot {
    return snapshotOf(this.#revision, this.#records);
  }

  verdictOf(
    pluginId: string,
    sealedObject?: InstalledLifecycleObjectReference,
  ): InstalledLifecycleVerdict | undefined {
    return verdictOf(
      this.#records.find((record) => record.pluginId === pluginId),
      sealedObject,
    );
  }

  approve(request: InstalledLifecycleApproveRequest): Promise<InstalledLifecycleSnapshot> {
    const candidate = this.#candidates.get(request.pluginId);
    if (candidate?.sealedObject === undefined || candidate.digest !== request.expectedDigest) {
      return Promise.reject(
        lifecycleError('PLUGIN_LIFECYCLE_DIGEST_CHANGED', '插件摘要已变化，请刷新后重新批准。'),
      );
    }
    return this.#mutate(request, async () => {
      if (!(await verifyReference(this.options.objectsRoot, candidate.sealedObject!))) {
        throw lifecycleError(
          'PLUGIN_LIFECYCLE_OBJECT_INVALID',
          '已封存插件对象无法通过完整性校验。',
        );
      }
      return {
        pluginId: request.pluginId,
        ...candidate.sealedObject!,
        approved: true,
        desiredEnabled: false,
        removed: false,
        recoveryHeld: true,
        objectState: 'verified' as const,
      };
    });
  }

  enable(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot> {
    return this.#updateExisting(request, async (record) => {
      if (!record.approved || record.removed || record.objectState !== 'verified') {
        throw lifecycleError('PLUGIN_LIFECYCLE_OBJECT_INVALID', '插件没有可启用的已批准封存对象。');
      }
      if (!(await verifyReference(this.options.objectsRoot, record))) {
        throw lifecycleError(
          'PLUGIN_LIFECYCLE_OBJECT_INVALID',
          '已封存插件对象无法通过完整性校验。',
        );
      }
      return { ...record, desiredEnabled: true };
    });
  }

  disable(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot> {
    return this.#updateExisting(request, async (record) => ({ ...record, desiredEnabled: false }));
  }

  revoke(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot> {
    return this.#updateExisting(request, async (record) => ({
      ...record,
      approved: false,
      desiredEnabled: false,
      recoveryHeld: true,
    }));
  }

  remove(request: InstalledLifecycleRequest): Promise<InstalledLifecycleSnapshot> {
    return this.#updateExisting(request, async (record) => ({
      ...record,
      approved: false,
      desiredEnabled: false,
      removed: true,
      recoveryHeld: true,
    }));
  }

  #updateExisting(
    request: InstalledLifecycleRequest,
    update: (record: RuntimeRecord) => Promise<RuntimeRecord>,
  ): Promise<InstalledLifecycleSnapshot> {
    return this.#mutate(request, async (records) => {
      const record = records.find((item) => item.pluginId === request.pluginId);
      if (record === undefined) {
        throw lifecycleError('PLUGIN_LIFECYCLE_RECORD_MISSING', '插件没有持久生命周期记录。');
      }
      return update(record);
    });
  }

  #mutate(
    request: InstalledLifecycleRequest,
    update: (records: readonly RuntimeRecord[]) => Promise<RuntimeRecord>,
  ): Promise<InstalledLifecycleSnapshot> {
    return this.options.persistence.runExclusive(async () => {
      const latest = parseDocument(await this.options.persistence.read());
      if (latest.revision !== request.expectedRevision) {
        throw lifecycleError(
          'PLUGIN_LIFECYCLE_REVISION_CONFLICT',
          '插件生命周期 revision 已变化，请刷新后重试。',
        );
      }
      const records = await runtimeRecordsOf(latest, this.options.objectsRoot);
      const changed = Object.freeze(await update(records));
      const nextRecords = [
        ...records.filter((record) => record.pluginId !== changed.pluginId),
        changed,
      ].sort((left, right) => left.pluginId.localeCompare(right.pluginId));
      const next: StoredDocument = Object.freeze({
        version: 1,
        revision: latest.revision + 1,
        plugins: Object.freeze(nextRecords.map(storedOf)),
      });
      await this.options.persistence.write(JSON.stringify(next));
      this.#revision = next.revision;
      this.#records = Object.freeze(nextRecords);
      return this.snapshot();
    });
  }
}

export function createInstalledPluginLifecycle(
  options: InstalledLifecycleOptions,
  candidates: readonly InstalledPluginCandidate[],
): Promise<InstalledPluginLifecycle> {
  return InstalledLifecycleCoordinator.create(options, candidates);
}
