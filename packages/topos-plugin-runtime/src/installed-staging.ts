import { randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { pluginPackageDigest } from './installed-discovery.js';
import { parseInstalledObjectSeal } from './installed-object-format.js';

export type InstalledPluginStagingErrorCode =
  | 'PLUGIN_SOURCE_CHANGED_DURING_STAGE'
  | 'PLUGIN_STAGE_UNSAFE_ENTRY'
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

async function copyTree(sourceRoot: string, destinationRoot: string): Promise<void> {
  await mkdir(destinationRoot, { recursive: true });
  for (const entry of await readdir(sourceRoot, { withFileTypes: true })) {
    const source = path.join(sourceRoot, entry.name);
    const destination = path.join(destinationRoot, entry.name);
    const info = await lstat(source);
    if (info.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop -- 复制顺序与完整树复验保持确定。
      await copyTree(source, destination);
    } else if (info.isFile() && info.nlink === 1) {
      // eslint-disable-next-line no-await-in-loop -- 每个文件复制后统一执行摘要与 fsync。
      await copyFile(source, destination);
    } else {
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

async function committedDigest(objectRoot: string): Promise<string | undefined> {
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
      throw new TypeError('Installed object seal is not executable by the v1 staging reader.');
    }
    return value.digest;
  } catch (error) {
    if (errno(error) === 'ENOENT') {
      return undefined;
    }
    throw stagingError('PLUGIN_OBJECT_PUBLISH_CONFLICT', '插件对象的 committed seal 无法解析。');
  }
}

async function verifyObject(objectRoot: string, digest: string): Promise<boolean> {
  const packageRoot = path.join(objectRoot, 'package');
  try {
    const [objectInfo, packageInfo, resolvedObject, resolvedPackage] = await Promise.all([
      lstat(objectRoot),
      lstat(packageRoot),
      realpath(objectRoot),
      realpath(packageRoot),
    ]);
    if (
      !objectInfo.isDirectory() ||
      !packageInfo.isDirectory() ||
      !inside(resolvedObject, resolvedPackage)
    ) {
      return false;
    }
    await validateTree(packageRoot);
    return (await pluginPackageDigest(packageRoot)) === digest;
  } catch {
    return false;
  }
}

async function writeSeal(objectRoot: string, digest: string): Promise<void> {
  const temporary = path.join(objectRoot, `.seal-${randomUUID()}`);
  await writeFile(temporary, JSON.stringify({ version: 1, digest }));
  await fsyncFile(temporary);
  await rename(temporary, path.join(objectRoot, sealName));
  await fsyncDirectory(objectRoot);
  await fsyncDirectory(path.dirname(objectRoot));
}

async function sourceUnchanged(sourceRoot: string, digest: string): Promise<void> {
  try {
    await validateTree(sourceRoot);
    if ((await pluginPackageDigest(sourceRoot)) === digest) {
      return;
    }
  } catch {
    // 下方统一给出稳定机器码。
  }
  throw stagingError(
    'PLUGIN_SOURCE_CHANGED_DURING_STAGE',
    '插件安装目录在不可变对象发布期间发生变化。',
  );
}

async function reuseOrRecoverObject(objectRoot: string, digest: string): Promise<boolean> {
  const sealDigest = await committedDigest(objectRoot);
  const valid = await verifyObject(objectRoot, digest);
  if (sealDigest !== undefined) {
    if (sealDigest !== digest || !valid) {
      throw stagingError(
        'PLUGIN_OBJECT_PUBLISH_CONFLICT',
        '既有内容寻址插件对象与声明摘要不一致。',
      );
    }
    await makeReadOnly(objectRoot);
    return true;
  }
  if (valid) {
    await writeSeal(objectRoot, digest);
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
  sourceRoot: string,
  objectsRoot: string,
  digest: string,
  options: StageInstalledPackageOptions,
): Promise<string> {
  const objectRoot = objectDirectory(objectsRoot, digest);
  const digestRoot = path.dirname(objectRoot);
  const objectKey = path.basename(objectRoot);
  const lock = `${objectRoot}.lock`;
  await mkdir(digestRoot, { recursive: true });
  const release = await acquirePublicationLock(lock);
  const stagingPrefix = `.staging-${objectKey}-`;
  const temporary = path.join(digestRoot, `${stagingPrefix}${randomUUID()}`);
  try {
    for (const entry of await readdir(digestRoot)) {
      if (entry.startsWith(stagingPrefix)) {
        // eslint-disable-next-line no-await-in-loop -- 仅持有同 digest publication lock 时清理残留。
        await rm(path.join(digestRoot, entry), { recursive: true, force: true });
      }
    }
    await sourceUnchanged(sourceRoot, digest);
    if (await reuseOrRecoverObject(objectRoot, digest)) {
      return path.join(objectRoot, 'package');
    }
    const stagedPackage = path.join(temporary, 'package');
    await copyTree(sourceRoot, stagedPackage);
    await validateTree(stagedPackage);
    await options.afterCopy?.(stagedPackage);
    if ((await pluginPackageDigest(stagedPackage)) !== digest) {
      throw stagingError('PLUGIN_SOURCE_CHANGED_DURING_STAGE', '插件复制结果与观察摘要不一致。');
    }
    await options.afterCopiedDigest?.();
    await sourceUnchanged(sourceRoot, digest);
    await fsyncTree(temporary);
    await rename(temporary, objectRoot);
    await options.afterPublishBeforeSeal?.();
    await writeSeal(objectRoot, digest);
    await makeReadOnly(objectRoot);
    return path.join(objectRoot, 'package');
  } finally {
    await rm(temporary, { recursive: true, force: true });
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
  const digest = await pluginPackageDigest(sourceRoot);
  await options.afterSourceDigest?.();
  const packageRoot = await publishObject(sourceRoot, objectsRoot, digest, options);
  return Object.freeze({ directory: path.basename(sourceRoot), packageRoot, digest });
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
