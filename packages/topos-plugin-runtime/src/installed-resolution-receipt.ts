import { createHash } from 'node:crypto';

export type InstalledFileFormat = 'module' | 'commonjs' | 'json' | 'wasm' | 'addon' | 'asset';

export interface InstalledResolutionReceiptV1 {
  readonly version: 1;
  readonly algorithm: 'topos.installed-resolution.v1';
  readonly rootNodeId: string;
  readonly target: Readonly<Record<'platform' | 'arch' | 'nodeVersion' | 'modulesAbi', string>>;
  readonly conditionSets: readonly Readonly<{
    id: string;
    mode: 'import' | 'require';
    conditions: readonly string[];
  }>[];
  readonly files: readonly Readonly<{
    path: string;
    digest: string;
    size: number;
    executable: boolean;
    format: InstalledFileFormat;
  }>[];
  readonly packages: readonly Readonly<{
    nodeId: string;
    name: string;
    version: string;
    root: string;
    manifestDigest: string;
  }>[];
  readonly dependencyEdges: readonly Readonly<{
    consumerNodeId: string;
    dependencyName: string;
    kind: 'dependency' | 'optional' | 'peer';
    targetNodeId?: string;
    omitted?: 'not-installed' | 'target-mismatch';
  }>[];
  readonly resolutions: readonly Readonly<{
    importer: string;
    specifier: string;
    mode: 'import' | 'require';
    conditionSetId: string;
    target: string;
    targetDigest: string;
    format: InstalledFileFormat;
  }>[];
  readonly builtins: readonly string[];
  readonly nativeAddons: readonly Readonly<{
    path: string;
    digest: string;
    platform: string;
    arch: string;
    modulesAbi: string;
  }>[];
}

type JsonRecord = Record<string, unknown>;

const digestPattern = /^sha256:[0-9a-f]{64}$/u;
const nodeIdPattern = /^[a-z0-9][a-z0-9._-]*$/u;
const modulesAbiPattern = /^[1-9][0-9]*$/u;
const formats = new Set<InstalledFileFormat>([
  'module',
  'commonjs',
  'json',
  'wasm',
  'addon',
  'asset',
]);

function recordOf(value: unknown, name: string): JsonRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${name} must be an object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${name} must be a plain object.`);
  }
  return value as JsonRecord;
}

function exactKeys(value: JsonRecord, expected: readonly string[], name: string): void {
  const actual = Object.keys(value).sort();
  const allowed = [...expected].sort();
  if (actual.length !== allowed.length || actual.some((key, index) => key !== allowed[index])) {
    throw new TypeError(`${name} contains missing or unknown fields.`);
  }
}

function arrayOf(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new TypeError(`${name} must be an array.`);
  }
  return value;
}

function stringOf(value: unknown, name: string): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value ||
    value.includes('\0')
  ) {
    throw new TypeError(`${name} must be a non-empty canonical string.`);
  }
  return value;
}

function digestOf(value: unknown, name: string): string {
  const digest = stringOf(value, name);
  if (!digestPattern.test(digest)) {
    throw new TypeError(`${name} must be a SHA-256 digest.`);
  }
  return digest;
}

function relativePathOf(value: unknown, name: string): string {
  const path = stringOf(value, name);
  const segments = path.split('/');
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new TypeError(`${name} must be a canonical object-relative POSIX path.`);
  }
  return path;
}

function sortedUnique<T>(values: readonly T[], keyOf: (value: T) => string, name: string): void {
  let previous: string | undefined;
  for (const value of values) {
    const key = keyOf(value);
    if (previous !== undefined && key <= previous) {
      throw new TypeError(`${name} must be strictly sorted without duplicates.`);
    }
    previous = key;
  }
}

function targetOf(value: unknown): InstalledResolutionReceiptV1['target'] {
  const target = recordOf(value, 'target');
  exactKeys(target, ['platform', 'arch', 'nodeVersion', 'modulesAbi'], 'target');
  const modulesAbi = stringOf(target.modulesAbi, 'target.modulesAbi');
  if (!modulesAbiPattern.test(modulesAbi)) {
    throw new TypeError('target.modulesAbi must be a positive integer string.');
  }
  return Object.freeze({
    platform: stringOf(target.platform, 'target.platform'),
    arch: stringOf(target.arch, 'target.arch'),
    nodeVersion: stringOf(target.nodeVersion, 'target.nodeVersion'),
    modulesAbi,
  });
}

function conditionSetsOf(value: unknown): InstalledResolutionReceiptV1['conditionSets'] {
  const result = arrayOf(value, 'conditionSets').map((item, index) => {
    const conditionSet = recordOf(item, `conditionSets[${index}]`);
    exactKeys(conditionSet, ['id', 'mode', 'conditions'], `conditionSets[${index}]`);
    const mode = conditionSet.mode;
    if (mode !== 'import' && mode !== 'require') {
      throw new TypeError(`conditionSets[${index}].mode is invalid.`);
    }
    const conditions = arrayOf(conditionSet.conditions, `conditionSets[${index}].conditions`).map(
      (condition, conditionIndex) =>
        stringOf(condition, `conditionSets[${index}].conditions[${conditionIndex}]`),
    );
    sortedUnique(conditions, (condition) => condition, `conditionSets[${index}].conditions`);
    return Object.freeze({
      id: stringOf(conditionSet.id, `conditionSets[${index}].id`),
      mode,
      conditions: Object.freeze(conditions),
    });
  });
  sortedUnique(result, (item) => item.id, 'conditionSets');
  return Object.freeze(result);
}

function formatOf(value: unknown, name: string): InstalledFileFormat {
  if (typeof value !== 'string' || !formats.has(value as InstalledFileFormat)) {
    throw new TypeError(`${name} is invalid.`);
  }
  return value as InstalledFileFormat;
}

function filesOf(value: unknown): InstalledResolutionReceiptV1['files'] {
  const result = arrayOf(value, 'files').map((item, index) => {
    const file = recordOf(item, `files[${index}]`);
    exactKeys(file, ['path', 'digest', 'size', 'executable', 'format'], `files[${index}]`);
    if (!Number.isSafeInteger(file.size) || (file.size as number) < 0) {
      throw new TypeError(`files[${index}].size is invalid.`);
    }
    if (typeof file.executable !== 'boolean') {
      throw new TypeError(`files[${index}].executable is invalid.`);
    }
    return Object.freeze({
      path: relativePathOf(file.path, `files[${index}].path`),
      digest: digestOf(file.digest, `files[${index}].digest`),
      size: file.size as number,
      executable: file.executable,
      format: formatOf(file.format, `files[${index}].format`),
    });
  });
  sortedUnique(result, (item) => item.path, 'files');
  return Object.freeze(result);
}

function packagesOf(value: unknown): InstalledResolutionReceiptV1['packages'] {
  const result = arrayOf(value, 'packages').map((item, index) => {
    const pkg = recordOf(item, `packages[${index}]`);
    exactKeys(pkg, ['nodeId', 'name', 'version', 'root', 'manifestDigest'], `packages[${index}]`);
    const nodeId = stringOf(pkg.nodeId, `packages[${index}].nodeId`);
    if (!nodeIdPattern.test(nodeId)) {
      throw new TypeError(`packages[${index}].nodeId is invalid.`);
    }
    return Object.freeze({
      nodeId,
      name: stringOf(pkg.name, `packages[${index}].name`),
      version: stringOf(pkg.version, `packages[${index}].version`),
      root: relativePathOf(pkg.root, `packages[${index}].root`),
      manifestDigest: digestOf(pkg.manifestDigest, `packages[${index}].manifestDigest`),
    });
  });
  sortedUnique(result, (item) => item.nodeId, 'packages');
  return Object.freeze(result);
}

function dependencyEdgesOf(value: unknown): InstalledResolutionReceiptV1['dependencyEdges'] {
  const result = arrayOf(value, 'dependencyEdges').map((item, index) => {
    const edge = recordOf(item, `dependencyEdges[${index}]`);
    const hasTarget = Object.hasOwn(edge, 'targetNodeId');
    const hasOmitted = Object.hasOwn(edge, 'omitted');
    if (hasTarget === hasOmitted) {
      throw new TypeError(`dependencyEdges[${index}] must choose targetNodeId or omitted.`);
    }
    exactKeys(
      edge,
      ['consumerNodeId', 'dependencyName', 'kind', hasTarget ? 'targetNodeId' : 'omitted'],
      `dependencyEdges[${index}]`,
    );
    const kind = edge.kind;
    if (kind !== 'dependency' && kind !== 'optional' && kind !== 'peer') {
      throw new TypeError(`dependencyEdges[${index}].kind is invalid.`);
    }
    const dependencyKind: 'dependency' | 'optional' | 'peer' = kind;
    const common = {
      consumerNodeId: stringOf(edge.consumerNodeId, `dependencyEdges[${index}].consumerNodeId`),
      dependencyName: stringOf(edge.dependencyName, `dependencyEdges[${index}].dependencyName`),
      kind: dependencyKind,
    };
    if (hasTarget) {
      return Object.freeze({
        ...common,
        targetNodeId: stringOf(edge.targetNodeId, `dependencyEdges[${index}].targetNodeId`),
      });
    }
    if (edge.omitted !== 'not-installed' && edge.omitted !== 'target-mismatch') {
      throw new TypeError(`dependencyEdges[${index}].omitted is invalid.`);
    }
    if (kind === 'dependency') {
      throw new TypeError(`dependencyEdges[${index}] cannot omit a required dependency.`);
    }
    return Object.freeze({ ...common, omitted: edge.omitted });
  });
  sortedUnique(
    result,
    (item) => `${item.consumerNodeId}\0${item.dependencyName}\0${item.kind}`,
    'dependencyEdges',
  );
  return Object.freeze(result);
}

function resolutionsOf(value: unknown): InstalledResolutionReceiptV1['resolutions'] {
  const result = arrayOf(value, 'resolutions').map((item, index) => {
    const resolution = recordOf(item, `resolutions[${index}]`);
    exactKeys(
      resolution,
      ['importer', 'specifier', 'mode', 'conditionSetId', 'target', 'targetDigest', 'format'],
      `resolutions[${index}]`,
    );
    const mode = resolution.mode;
    if (mode !== 'import' && mode !== 'require') {
      throw new TypeError(`resolutions[${index}].mode is invalid.`);
    }
    const specifier = stringOf(resolution.specifier, `resolutions[${index}].specifier`);
    if (specifier.includes('\\') || specifier.startsWith('/') || /^[a-z]+:/iu.test(specifier)) {
      throw new TypeError(`resolutions[${index}].specifier is invalid.`);
    }
    return Object.freeze({
      importer: relativePathOf(resolution.importer, `resolutions[${index}].importer`),
      specifier,
      mode,
      conditionSetId: stringOf(resolution.conditionSetId, `resolutions[${index}].conditionSetId`),
      target: relativePathOf(resolution.target, `resolutions[${index}].target`),
      targetDigest: digestOf(resolution.targetDigest, `resolutions[${index}].targetDigest`),
      format: formatOf(resolution.format, `resolutions[${index}].format`),
    });
  });
  sortedUnique(
    result,
    (item) => `${item.importer}\0${item.specifier}\0${item.mode}\0${item.conditionSetId}`,
    'resolutions',
  );
  return Object.freeze(result);
}

function builtinsOf(value: unknown): readonly string[] {
  const result = arrayOf(value, 'builtins').map((item, index) => {
    const builtin = stringOf(item, `builtins[${index}]`);
    if (!builtin.startsWith('node:')) {
      throw new TypeError(`builtins[${index}] must use the node: scheme.`);
    }
    return builtin;
  });
  sortedUnique(result, (item) => item, 'builtins');
  return Object.freeze(result);
}

function nativeAddonsOf(value: unknown): InstalledResolutionReceiptV1['nativeAddons'] {
  const result = arrayOf(value, 'nativeAddons').map((item, index) => {
    const addon = recordOf(item, `nativeAddons[${index}]`);
    exactKeys(
      addon,
      ['path', 'digest', 'platform', 'arch', 'modulesAbi'],
      `nativeAddons[${index}]`,
    );
    const modulesAbi = stringOf(addon.modulesAbi, `nativeAddons[${index}].modulesAbi`);
    if (!modulesAbiPattern.test(modulesAbi)) {
      throw new TypeError(`nativeAddons[${index}].modulesAbi is invalid.`);
    }
    return Object.freeze({
      path: relativePathOf(addon.path, `nativeAddons[${index}].path`),
      digest: digestOf(addon.digest, `nativeAddons[${index}].digest`),
      platform: stringOf(addon.platform, `nativeAddons[${index}].platform`),
      arch: stringOf(addon.arch, `nativeAddons[${index}].arch`),
      modulesAbi,
    });
  });
  sortedUnique(result, (item) => item.path, 'nativeAddons');
  return Object.freeze(result);
}

function validateReferences(receipt: InstalledResolutionReceiptV1): void {
  const packages = new Map(receipt.packages.map((item) => [item.nodeId, item]));
  const files = new Map(receipt.files.map((item) => [item.path, item]));
  const conditions = new Map(receipt.conditionSets.map((item) => [item.id, item]));
  if (!packages.has(receipt.rootNodeId)) {
    throw new TypeError('rootNodeId does not reference a package.');
  }
  for (const pkg of receipt.packages) {
    const manifest = files.get(`${pkg.root}/package.json`);
    if (manifest?.digest !== pkg.manifestDigest) {
      throw new TypeError(`Package ${pkg.nodeId} does not reference its manifest bytes.`);
    }
  }
  for (const edge of receipt.dependencyEdges) {
    if (
      !packages.has(edge.consumerNodeId) ||
      (edge.targetNodeId && !packages.has(edge.targetNodeId))
    ) {
      throw new TypeError('A dependency edge contains a dangling package reference.');
    }
  }
  for (const resolution of receipt.resolutions) {
    const conditionSet = conditions.get(resolution.conditionSetId);
    const target = files.get(resolution.target);
    if (
      !files.has(resolution.importer) ||
      conditionSet?.mode !== resolution.mode ||
      target?.digest !== resolution.targetDigest ||
      target.format !== resolution.format
    ) {
      throw new TypeError('A resolution contains a dangling or inconsistent reference.');
    }
  }
  for (const addon of receipt.nativeAddons) {
    const file = files.get(addon.path);
    if (
      file?.format !== 'addon' ||
      file.digest !== addon.digest ||
      addon.platform !== receipt.target.platform ||
      addon.arch !== receipt.target.arch ||
      addon.modulesAbi !== receipt.target.modulesAbi
    ) {
      throw new TypeError('A native addon contains a dangling or incompatible reference.');
    }
  }
}

function receiptOf(value: unknown): InstalledResolutionReceiptV1 {
  const receipt = recordOf(value, 'receipt');
  exactKeys(
    receipt,
    [
      'version',
      'algorithm',
      'rootNodeId',
      'target',
      'conditionSets',
      'files',
      'packages',
      'dependencyEdges',
      'resolutions',
      'builtins',
      'nativeAddons',
    ],
    'receipt',
  );
  if (receipt.version !== 1 || receipt.algorithm !== 'topos.installed-resolution.v1') {
    throw new TypeError('Installed resolution receipt protocol is unsupported.');
  }
  const rootNodeId = stringOf(receipt.rootNodeId, 'rootNodeId');
  if (!nodeIdPattern.test(rootNodeId)) {
    throw new TypeError('rootNodeId is invalid.');
  }
  const result: InstalledResolutionReceiptV1 = Object.freeze({
    version: 1,
    algorithm: 'topos.installed-resolution.v1',
    rootNodeId,
    target: targetOf(receipt.target),
    conditionSets: conditionSetsOf(receipt.conditionSets),
    files: filesOf(receipt.files),
    packages: packagesOf(receipt.packages),
    dependencyEdges: dependencyEdgesOf(receipt.dependencyEdges),
    resolutions: resolutionsOf(receipt.resolutions),
    builtins: builtinsOf(receipt.builtins),
    nativeAddons: nativeAddonsOf(receipt.nativeAddons),
  });
  validateReferences(result);
  return result;
}

export function encodeInstalledResolutionReceipt(value: unknown): string {
  return JSON.stringify(receiptOf(value));
}

export function parseInstalledResolutionReceipt(source: string): InstalledResolutionReceiptV1 {
  let decoded: unknown;
  try {
    decoded = JSON.parse(source);
  } catch {
    throw new TypeError('Installed resolution receipt is not valid JSON.');
  }
  const receipt = receiptOf(decoded);
  if (JSON.stringify(receipt) !== source) {
    throw new TypeError('Installed resolution receipt bytes are not canonical.');
  }
  return receipt;
}

export function installedResolutionReceiptDigest(source: string): string {
  parseInstalledResolutionReceipt(source);
  return `sha256:${createHash('sha256').update(source, 'utf8').digest('hex')}`;
}
