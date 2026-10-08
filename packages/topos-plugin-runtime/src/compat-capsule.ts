import { createHash } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';

import {
  parse,
  type Expression,
  type ExportDefaultDeclaration,
  type ExportNamedDeclaration,
  type Literal,
  type ObjectExpression,
  type Property,
  type VariableDeclaration,
} from 'acorn';

import type { PluginCompatArtifactIdentity } from './candidate-pipeline.js';

export type CompatCapsuleImporter = (specifier: string) => Promise<unknown>;

export interface CompatCapsuleInstanceIdentity {
  /** 权威 ownership claim 中的插件 id。 */
  readonly ownerId: string;
  /** 每次 runtime/discovery 实例唯一；禁止跨 runtime 复用模块 namespace。 */
  readonly runtimeId: string;
}

export interface CapturedCompatCapsule {
  /** 捕获时的 exact owner；不进入公开的 compat artifact identity。 */
  readonly ownerId: string;
  readonly identity: PluginCompatArtifactIdentity;
  load(): Promise<unknown>;
}

const capturedCompatCapsules = new WeakSet<object>();

export function assertCapturedCompatCapsule(
  capsule: CapturedCompatCapsule,
): asserts capsule is CapturedCompatCapsule {
  if (!capturedCompatCapsules.has(capsule)) {
    throw new CompatCapsuleError('历史兼容 capsule 必须来自不可变捕获入口。');
  }
}

export interface CompatCapsuleCaptureHooks {
  /** 仅供竞态测试在初始路径身份快照之后制造替换。 */
  readonly afterPathInspection?: () => void | Promise<void>;
}

export class CompatCapsuleError extends Error {
  readonly code = 'PLUGIN_COMPAT_CAPSULE_INVALID';

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CompatCapsuleError';
  }
}

const MAX_CAPSULE_PROGRAM_BYTES = 1_048_576;

function capsuleDigest(entry: string, bytes: Uint8Array): string {
  const hash = createHash('sha256');
  hash.update('topos.compat-capsule.v1\0');
  hash.update(entry);
  hash.update('\0');
  hash.update(bytes);
  return `sha256:${hash.digest('hex')}`;
}

function canonicalEntryOf(entry: string): string {
  if (entry === '' || entry !== entry.trim() || entry.includes('\0') || entry.includes('\\')) {
    throw new CompatCapsuleError('历史兼容 capsule 入口必须是规范的包内 POSIX 相对路径。');
  }
  const canonical = path.posix.normalize(entry);
  if (
    canonical === '.' ||
    canonical === '..' ||
    canonical.startsWith('../') ||
    path.posix.isAbsolute(canonical)
  ) {
    throw new CompatCapsuleError('历史兼容 capsule 入口必须位于插件包根内。');
  }
  return canonical;
}

function within(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

interface PathIdentitySnapshot {
  readonly path: string;
  readonly stat: Stats;
  readonly kind: 'directory' | 'file';
}

async function inspectPathSegments(
  root: string,
  entry: string,
): Promise<readonly PathIdentitySnapshot[]> {
  const segments = entry.split('/');
  const snapshots: PathIdentitySnapshot[] = [];
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    // eslint-disable-next-line no-await-in-loop -- 每一级都必须在下一次解析前拒绝符号链接。
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) {
      throw new CompatCapsuleError('历史兼容 capsule 路径不得包含符号链接。');
    }
    const last = index === segments.length - 1;
    if ((!last && !stat.isDirectory()) || (last && !stat.isFile())) {
      throw new CompatCapsuleError('历史兼容 capsule 入口必须是包根内的普通文件。');
    }
    snapshots.push({ path: current, stat, kind: last ? 'file' : 'directory' });
  }
  return snapshots;
}

async function assertPathIdentityStable(snapshots: readonly PathIdentitySnapshot[]): Promise<void> {
  const currentStats = await Promise.all(snapshots.map(async (snapshot) => lstat(snapshot.path)));
  for (const [index, snapshot] of snapshots.entries()) {
    const current = currentStats[index]!;
    const expectedKind = snapshot.kind === 'directory' ? current.isDirectory() : current.isFile();
    if (current.isSymbolicLink() || !expectedKind || !sameFile(snapshot.stat, current)) {
      throw new CompatCapsuleError('历史兼容 capsule 路径在捕获期间发生变化。');
    }
  }
}

async function readCapturedBytes(
  packageRoot: string,
  entry: string,
  hooks: CompatCapsuleCaptureHooks,
): Promise<Buffer> {
  const root = path.resolve(packageRoot);
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new CompatCapsuleError('历史兼容 capsule 的插件包根必须是真实目录。');
  }
  const segmentSnapshots = await inspectPathSegments(root, entry);
  const pathSnapshots: readonly PathIdentitySnapshot[] = [
    { path: root, stat: rootStat, kind: 'directory' },
    ...segmentSnapshots,
  ];
  await hooks.afterPathInspection?.();
  const rootReal = await realpath(root);
  const requested = path.resolve(root, ...entry.split('/'));
  const entryReal = await realpath(requested);
  if (!within(rootReal, entryReal)) {
    throw new CompatCapsuleError('历史兼容 capsule 真实路径逃出插件包根。');
  }
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const handle = await open(entryReal, constants.O_RDONLY | noFollow);
  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      throw new CompatCapsuleError('历史兼容 capsule 入口必须是普通文件。');
    }
    const bytes = await handle.readFile();
    await assertPathIdentityStable(pathSnapshots);
    const [rootAfter, entryAfter] = await Promise.all([realpath(root), realpath(requested)]);
    if (rootAfter !== rootReal || entryAfter !== entryReal || !within(rootAfter, entryAfter)) {
      throw new CompatCapsuleError('历史兼容 capsule 路径在捕获期间发生变化。');
    }
    const entryAfterStat = await lstat(entryAfter);
    if (entryAfterStat.isSymbolicLink() || !sameFile(openedStat, entryAfterStat)) {
      throw new CompatCapsuleError('历史兼容 capsule 文件在捕获期间发生变化。');
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

function literalIsData(literal: Literal): boolean {
  return (
    literal.regex === undefined &&
    literal.bigint === undefined &&
    (literal.value === null ||
      typeof literal.value === 'string' ||
      typeof literal.value === 'boolean' ||
      (typeof literal.value === 'number' && Number.isFinite(literal.value)))
  );
}

function unsupportedSyntax(entry: string, cause?: unknown): CompatCapsuleError {
  return new CompatCapsuleError(
    `历史兼容 capsule ${entry} 只允许 export const/default 的声明式数据；不允许调用、函数、import、全局访问或字符串代码。`,
    cause === undefined ? undefined : { cause },
  );
}

function assertProperty(property: Property, entry: string): void {
  if (
    property.kind !== 'init' ||
    property.method ||
    property.computed ||
    property.shorthand ||
    (property.key.type !== 'Identifier' &&
      !(property.key.type === 'Literal' && typeof property.key.value === 'string'))
  ) {
    throw unsupportedSyntax(entry);
  }
  const key = property.key.type === 'Identifier' ? property.key.name : property.key.value;
  if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
    throw unsupportedSyntax(entry);
  }
  assertDataExpression(property.value, entry);
}

function assertObject(object: ObjectExpression, entry: string): void {
  for (const property of object.properties) {
    if (property.type !== 'Property') {
      throw unsupportedSyntax(entry);
    }
    assertProperty(property, entry);
  }
}

function assertDataExpression(expression: Expression, entry: string): void {
  if (expression.type === 'Literal') {
    if (!literalIsData(expression)) {
      throw unsupportedSyntax(entry);
    }
    return;
  }
  if (expression.type === 'ArrayExpression') {
    for (const element of expression.elements) {
      if (element === null || element.type === 'SpreadElement') {
        throw unsupportedSyntax(entry);
      }
      assertDataExpression(element, entry);
    }
    return;
  }
  if (expression.type === 'ObjectExpression') {
    assertObject(expression, entry);
    return;
  }
  if (
    expression.type === 'UnaryExpression' &&
    expression.operator === '-' &&
    expression.argument.type === 'Literal' &&
    typeof expression.argument.value === 'number' &&
    Number.isFinite(expression.argument.value)
  ) {
    return;
  }
  throw unsupportedSyntax(entry);
}

function assertNamedExport(statement: ExportNamedDeclaration, entry: string): void {
  if (
    (statement.source !== null && statement.source !== undefined) ||
    statement.specifiers.length > 0 ||
    statement.declaration?.type !== 'VariableDeclaration'
  ) {
    throw unsupportedSyntax(entry);
  }
  const declaration = statement.declaration as VariableDeclaration;
  if (declaration.kind !== 'const') {
    throw unsupportedSyntax(entry);
  }
  for (const item of declaration.declarations) {
    if (item.id.type !== 'Identifier' || item.init === null || item.init === undefined) {
      throw unsupportedSyntax(entry);
    }
    assertDataExpression(item.init, entry);
  }
}

function assertDefaultExport(statement: ExportDefaultDeclaration, entry: string): void {
  assertDataExpression(statement.declaration as Expression, entry);
}

function assertDeclarativeCapsule(source: string, entry: string): void {
  let program;
  try {
    program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch (error) {
    throw unsupportedSyntax(entry, error);
  }
  if (program.body.length === 0) {
    throw unsupportedSyntax(entry);
  }
  for (const statement of program.body) {
    if (statement.type === 'ExportNamedDeclaration') {
      assertNamedExport(statement, entry);
    } else if (statement.type === 'ExportDefaultDeclaration') {
      assertDefaultExport(statement, entry);
    } else {
      throw unsupportedSyntax(entry);
    }
  }
}

function isolationKeyOf(instance: CompatCapsuleInstanceIdentity): string {
  if (
    instance.ownerId === '' ||
    instance.ownerId !== instance.ownerId.trim() ||
    instance.ownerId.includes('\0') ||
    instance.runtimeId === '' ||
    instance.runtimeId !== instance.runtimeId.trim() ||
    instance.runtimeId.includes('\0')
  ) {
    throw new CompatCapsuleError('历史兼容 capsule instance identity 必须完整。');
  }
  return createHash('sha256')
    .update('topos.compat-capsule-instance.v1\0')
    .update(instance.ownerId)
    .update('\0')
    .update(instance.runtimeId)
    .digest('base64url');
}

const importCapturedModule: CompatCapsuleImporter = async (specifier) =>
  import(/* @vite-ignore */ specifier);

/** 捕获一次入口原始字节；摘要与后续加载都只使用这份不可变内容快照。 */
export async function captureCompatCapsule(
  packageRoot: string,
  entry: string,
  version: string,
  instance: CompatCapsuleInstanceIdentity,
  importModule: CompatCapsuleImporter = importCapturedModule,
  hooks: CompatCapsuleCaptureHooks = {},
): Promise<CapturedCompatCapsule> {
  const canonicalEntry = canonicalEntryOf(entry);
  const bytes = await readCapturedBytes(packageRoot, canonicalEntry, hooks);
  if (bytes.byteLength > MAX_CAPSULE_PROGRAM_BYTES) {
    throw new CompatCapsuleError(
      `历史兼容 capsule 程序超过最大字节数 ${String(MAX_CAPSULE_PROGRAM_BYTES)}。`,
    );
  }
  assertDeclarativeCapsule(bytes.toString('utf8'), canonicalEntry);
  const digest = capsuleDigest(canonicalEntry, bytes);
  const isolationKey = isolationKeyOf(instance);
  const snapshotUrl = `data:text/javascript;base64,${bytes.toString('base64')}#${digest}.${isolationKey}`;
  const capsule = Object.freeze({
    ownerId: instance.ownerId,
    identity: Object.freeze({ version, digest }),
    load: () => importModule(snapshotUrl),
  });
  capturedCompatCapsules.add(capsule);
  return capsule;
}
