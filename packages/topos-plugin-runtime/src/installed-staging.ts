import { randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import {
  prepareInstalledDependencyClosure,
  verifyInstalledDependencyClosure,
  type PreparedInstalledObject,
} from './installed-dependency-closure.js';
import {
  encodeInstalledObjectSeal,
  parseInstalledObjectSeal,
  type InstalledObjectSealV2,
  type InstalledObjectTarget,
  type InstalledSealedObjectReference,
} from './installed-object-format.js';

export type InstalledPluginStagingErrorCode =
  | 'PLUGIN_MANIFEST_INVALID'
  | 'PLUGIN_SOURCE_CHANGED_DURING_STAGE'
  | 'PLUGIN_STAGE_UNSAFE_ENTRY'
  | 'PLUGIN_DEPENDENCY_CLOSURE_INVALID'
  | 'PLUGIN_OBJECT_PUBLISH_CONFLICT';

export class InstalledPluginStagingError extends Error {
  constructor(
    readonly code: InstalledPluginStagingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'InstalledPluginStagingError';
  }
}

export interface StagedInstalledPackage {
  readonly directory: string;
  readonly packageRoot: string;
  readonly digest: string;
  readonly sealedObject: InstalledSealedObjectReference;
}

export interface InstalledStagingRejection {
  readonly directory: string;
  readonly packageRoot: string;
  readonly code: InstalledPluginStagingErrorCode;
  readonly reason: string;
}

export interface StageInstalledPackageOptions {
  readonly afterSourceDigest?: (() => Promise<void> | void) | undefined;
  readonly afterCopy?: ((packageRoot: string) => Promise<void> | void) | undefined;
  readonly afterCopiedDigest?: (() => Promise<void> | void) | undefined;
  readonly afterPublishBeforeSeal?: (() => Promise<void> | void) | undefined;
}

const sealName = 'COMMITTED.json';

function stagingError(
  code: InstalledPluginStagingErrorCode,
  message: string,
): InstalledPluginStagingError {
  return new InstalledPluginStagingError(code, message);
}

function errno(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..');
}

async function validateTree(root: string, current = root): Promise<void> {
  if (!inside(root, current)) {
    throw stagingError('PLUGIN_STAGE_UNSAFE_ENTRY', `插件条目越出安装目录：${current}。`);
  }
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const source = path.join(current, entry.name);
    const info = await lstat(source);
    if (info.isSymbolicLink()) {
      throw stagingError('PLUGIN_STAGE_UNSAFE_ENTRY', `插件目录含符号链接：${source}。`);
    }
    if (info.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 安全检查必须覆盖完整目录树。
      await validateTree(root, source);
      continue;
    }
    if (!info.isFile() || info.nlink !== 1) {
      throw stagingError('PLUGIN_STAGE_UNSAFE_ENTRY', `插件目录含不安全文件条目：${source}。`);
    }
  }
}

async function fsyncFile(file: string): Promise<void> {
  const handle = await open(file, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function directoryFsyncRequired(platform: NodeJS.Platform): boolean {
  return platform !== 'win32';
}

async function fsyncDirectory(directory: string): Promise<void> {
  if (!directoryFsyncRequired(process.platform)) {
    return;
  }
  await fsyncFile(directory);
}

async function fsyncTree(current: string): Promise<void> {
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const target = path.join(current, entry.name);
    if (entry.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- publication 前逐层持久化。
      await fsyncTree(target);
    } else {
      // eslint-disable-next-line no-await-in-loop -- publication 前逐文件持久化。
      await fsyncFile(target);
    }
  }
  await fsyncDirectory(current);
}

async function makeReadOnly(current: string): Promise<void> {
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const target = path.join(current, entry.name);
    if (entry.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 先封存子目录再封存父目录。
      await makeReadOnly(target);
    } else {
      // eslint-disable-next-line no-await-in-loop -- 权限收紧是 publication 的一部分。
      const info = await lstat(target);
      // 保留 packaged companion 的执行位，只移除写权限。
      await chmod(target, info.mode & ~0o222);
    }
  }
  await chmod(current, 0o555);
}

async function processAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errno(error) === 'EPERM';
  }
}

async function staleLock(lock: string): Promise<boolean> {
  try {
    const owner = JSON.parse(await readFile(path.join(lock, 'owner.json'), 'utf8')) as {
      readonly pid?: unknown;
    };
    return typeof owner.pid !== 'number' || !(await processAlive(owner.pid));
  } catch {
    return true;
  }
}

async function waitTick(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
}

async function acquirePublicationLock(lock: string): Promise<() => Promise<void>> {
  const owner = Object.freeze({ pid: process.pid, token: randomUUID() });
  for (;;) {
    const claim = `${lock}.claim-${randomUUID()}`;
    await mkdir(claim);
    await writeFile(path.join(claim, 'owner.json'), JSON.stringify(owner));
    try {
      await rename(claim, lock);
      return async () => rm(lock, { recursive: true, force: true });
    } catch (error) {
      await rm(claim, { recursive: true, force: true });
      if (errno(error) !== 'EEXIST' && errno(error) !== 'ENOTEMPTY') {
        throw error;
      }
      if (await staleLock(lock)) {
        const quarantined = `${lock}.stale-${randomUUID()}`;
        try {
          await rename(lock, quarantined);
          await rm(quarantined, { recursive: true, force: true });
        } catch (renameError) {
          if (errno(renameError) !== 'ENOENT') {
            throw renameError;
          }
        }
      } else {
        await waitTick();
      }
    }
  }
}

function objectDirectory(objectsRoot: string, digest: string): string {
  return path.join(objectsRoot, 'sha256', digest.slice('sha256:'.length));
}

async function committedSeal(objectRoot: string): Promise<InstalledObjectSealV2 | undefined> {
  try {
    const seal = path.join(objectRoot, sealName);
    const info = await lstat(seal);
    if (!info.isFile() || info.nlink !== 1) {
      throw stagingError(
        'PLUGIN_OBJECT_PUBLISH_CONFLICT',
        '插件对象的 committed seal 不是独占普通文件。',
      );
    }
    const value = parseInstalledObjectSeal(await readFile(seal, 'utf8'));
    if (value.version !== 1) {
      return value;
    }
    throw new TypeError('Installed object seal v1 is not executable.');
  } catch (error) {
    if (errno(error) === 'ENOENT') {
      return undefined;
    }
    throw stagingError('PLUGIN_OBJECT_PUBLISH_CONFLICT', '插件对象的 committed seal 无法解析。');
  }
}

async function verifyObject(objectRoot: string, seal: InstalledObjectSealV2): Promise<boolean> {
  try {
    await verifyInstalledDependencyClosure(objectRoot, seal);
    return true;
  } catch {
    return false;
  }
}

async function writeSeal(objectRoot: string, seal: InstalledObjectSealV2): Promise<void> {
  const temporary = path.join(objectRoot, `.seal-${randomUUID()}`);
  await writeFile(temporary, encodeInstalledObjectSeal(seal));
  await fsyncFile(temporary);
  await rename(temporary, path.join(objectRoot, sealName));
  await fsyncDirectory(objectRoot);
  await fsyncDirectory(path.dirname(objectRoot));
}

async function reuseOrRecoverObject(
  objectRoot: string,
  expected: InstalledObjectSealV2,
): Promise<boolean> {
  const observed = await committedSeal(objectRoot);
  const valid = await verifyObject(objectRoot, observed ?? expected);
  if (observed !== undefined) {
    if (observed.objectDigest !== expected.objectDigest || !valid) {
      throw stagingError(
        'PLUGIN_OBJECT_PUBLISH_CONFLICT',
        '既有内容寻址插件对象与声明摘要不一致。',
      );
    }
    await makeReadOnly(objectRoot);
    return true;
  }
  if (valid) {
    await writeSeal(objectRoot, expected);
    await makeReadOnly(objectRoot);
    return true;
  }
  try {
    await lstat(objectRoot);
  } catch (error) {
    if (errno(error) === 'ENOENT') {
      return false;
    }
    throw error;
  }
  throw stagingError(
    'PLUGIN_OBJECT_PUBLISH_CONFLICT',
    '未封存的内容寻址插件对象与声明摘要不一致。',
  );
}

async function publishObject(
  preparedRoot: string,
  objectsRoot: string,
  prepared: PreparedInstalledObject,
  options: StageInstalledPackageOptions,
): Promise<string> {
  const objectRoot = objectDirectory(objectsRoot, prepared.objectDigest);
  const digestRoot = path.dirname(objectRoot);
  const lock = `${objectRoot}.lock`;
  await mkdir(digestRoot, { recursive: true });
  const release = await acquirePublicationLock(lock);
  try {
    if (await reuseOrRecoverObject(objectRoot, prepared.seal)) {
      return path.join(objectRoot, 'package');
    }
    await makeReadOnly(path.join(preparedRoot, 'package'));
    try {
      await makeReadOnly(path.join(preparedRoot, 'closure'));
    } catch (error) {
      if (errno(error) !== 'ENOENT') {
        throw error;
      }
    }
    await chmod(path.join(preparedRoot, 'RESOLUTION.json'), 0o444);
    await fsyncTree(preparedRoot);
    await rename(preparedRoot, objectRoot);
    await options.afterPublishBeforeSeal?.();
    await writeSeal(objectRoot, prepared.seal);
    await makeReadOnly(objectRoot);
    return path.join(objectRoot, 'package');
  } finally {
    await release();
  }
}

export async function stageInstalledPackage(
  sourceRoot: string,
  objectsRoot: string,
  options: StageInstalledPackageOptions = {},
): Promise<StagedInstalledPackage> {
  await mkdir(path.join(objectsRoot, 'sha256'), { recursive: true });
  try {
    await validateTree(sourceRoot);
  } catch (error) {
    if (error instanceof InstalledPluginStagingError) {
      throw error;
    }
    throw stagingError('PLUGIN_STAGE_UNSAFE_ENTRY', String(error));
  }
  const target: InstalledObjectTarget = Object.freeze({
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.versions.node,
    modulesAbi: process.versions.modules,
  });
  const preparedRoot = path.join(objectsRoot, `.prepare-${randomUUID()}`);
  await mkdir(preparedRoot, { recursive: true });
  try {
    const prepared = await prepareInstalledDependencyClosure(sourceRoot, preparedRoot, target, {
      afterGraphCapture: options.afterSourceDigest,
      afterCopy: options.afterCopy,
      afterCopiedDigest: options.afterCopiedDigest,
    });
    const packageRoot = await publishObject(preparedRoot, objectsRoot, prepared, options);
    return Object.freeze({
      directory: path.basename(sourceRoot),
      packageRoot,
      digest: prepared.rootPackageDigest,
      sealedObject: Object.freeze({
        objectDigest: prepared.objectDigest,
        rootPackageDigest: prepared.rootPackageDigest,
        closureDigest: prepared.closureDigest,
        resolutionReceiptDigest: prepared.resolutionReceiptDigest,
        target: prepared.seal.target,
      }),
    });
  } catch (error) {
    if (error instanceof InstalledPluginStagingError) {
      throw error;
    }
    const message = error instanceof Error ? error.message : String(error);
    let code: InstalledPluginStagingErrorCode = 'PLUGIN_DEPENDENCY_CLOSURE_INVALID';
    if (error instanceof SyntaxError) {
      code = 'PLUGIN_MANIFEST_INVALID';
    } else if (message.includes('changed while staging')) {
      code = 'PLUGIN_SOURCE_CHANGED_DURING_STAGE';
    }
    throw stagingError(code, message);
  } finally {
    await rm(preparedRoot, { recursive: true, force: true });
  }
}

export async function stageInstalledPackages(
  installedRoot: string,
  objectsRoot: string,
): Promise<{
  readonly staged: readonly StagedInstalledPackage[];
  readonly rejected: readonly InstalledStagingRejection[];
}> {
  let entries;
  try {
    entries = await readdir(installedRoot, { withFileTypes: true });
  } catch (error) {
    if (errno(error) === 'ENOENT') {
      return Object.freeze({ staged: Object.freeze([]), rejected: Object.freeze([]) });
    }
    throw error;
  }
  const staged: StagedInstalledPackage[] = [];
  const rejected: InstalledStagingRejection[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink()) {
      rejected.push({
        directory: entry.name,
        packageRoot: path.join(installedRoot, entry.name),
        code: 'PLUGIN_STAGE_UNSAFE_ENTRY',
        reason: '安装根中的插件候选不得是符号链接。',
      });
      continue;
    }
    if (!entry.isDirectory()) {
      continue;
    }
    const packageRoot = path.join(installedRoot, entry.name);
    try {
      // eslint-disable-next-line no-await-in-loop -- publication lock 与诊断顺序必须确定。
      staged.push(await stageInstalledPackage(packageRoot, objectsRoot));
    } catch (error) {
      const failure =
        error instanceof InstalledPluginStagingError
          ? error
          : stagingError('PLUGIN_STAGE_UNSAFE_ENTRY', String(error));
      rejected.push({
        directory: entry.name,
        packageRoot,
        code: failure.code,
        reason: failure.message,
      });
    }
  }
  return Object.freeze({ staged: Object.freeze(staged), rejected: Object.freeze(rejected) });
}
