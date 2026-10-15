import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  outputFingerprint,
  PORTABLE_CACHE_VERSION,
  relativeFilePaths,
  releaseInputPaths,
  WINDOWS_X64_TRIPLE,
} from './portable-package.mjs';

function releaseCacheKey(sourceFingerprint, recipeFingerprint) {
  return createHash('sha256')
    .update(`portable-cache-v${String(PORTABLE_CACHE_VERSION)}\0`)
    .update(WINDOWS_X64_TRIPLE)
    .update('\0')
    .update(sourceFingerprint)
    .update('\0')
    .update(recipeFingerprint)
    .digest('hex');
}

export function sharedPortableCachePaths(gitCommonDirectory, sourceFingerprint, recipeFingerprint) {
  const shared = sharedPortableCacheRoot(gitCommonDirectory);
  const releaseRoot = path.join(
    shared.root,
    'releases',
    releaseCacheKey(sourceFingerprint, recipeFingerprint),
  );
  return {
    ...shared,
    release: releaseInputPaths(releaseRoot),
    releaseRoot,
  };
}

export function sharedPortableCacheRoot(gitCommonDirectory) {
  const root = path.join(
    path.resolve(gitCommonDirectory),
    'topos-cache',
    'portable',
    `v${String(PORTABLE_CACHE_VERSION)}`,
    WINDOWS_X64_TRIPLE,
  );
  return {
    cargoTarget: path.join(root, 'cargo-target'),
    lock: path.join(root, 'package.lock'),
    root,
  };
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

async function staleLockRemoved(lockDirectory, staleGraceMs) {
  let owner;
  try {
    owner = JSON.parse(await readFile(path.join(lockDirectory, 'owner.json'), 'utf8'));
  } catch {
    owner = undefined;
  }
  if (Number.isInteger(owner?.pid) && processIsAlive(owner.pid)) {
    return false;
  }
  if (!Number.isInteger(owner?.pid)) {
    const info = await stat(lockDirectory).catch(() => undefined);
    if (info && Date.now() - info.mtimeMs < staleGraceMs) {
      return false;
    }
  }
  const abandoned = `${lockDirectory}.abandoned-${String(process.pid)}-${String(Date.now())}`;
  try {
    await rename(lockDirectory, abandoned);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return true;
    }
    return false;
  }
  await rm(abandoned, { recursive: true, force: true });
  return true;
}

export async function withDirectoryLock(
  lockDirectory,
  task,
  { pollIntervalMs = 250, staleGraceMs = 30_000, timeoutMs = 7_200_000 } = {},
) {
  await mkdir(path.dirname(lockDirectory), { recursive: true });
  const startedAt = Date.now();
  let acquired = false;
  while (!acquired) {
    try {
      await mkdir(lockDirectory);
      try {
        await writeFile(
          path.join(lockDirectory, 'owner.json'),
          `${JSON.stringify({ createdAt: new Date().toISOString(), pid: process.pid })}\n`,
        );
      } catch (error) {
        await rm(lockDirectory, { recursive: true, force: true });
        throw error;
      }
      acquired = true;
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        throw error;
      }
      if (await staleLockRemoved(lockDirectory, staleGraceMs)) {
        continue;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        throw new Error(`等待共享打包锁超时：${lockDirectory}`);
      }
      await delay(pollIntervalMs);
    }
  }
  try {
    return await task();
  } finally {
    await rm(lockDirectory, { recursive: true, force: true });
  }
}

async function cloneFile(source, destination) {
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(source, destination, fsConstants.COPYFILE_FICLONE);
}

async function cloneTree(source, destination) {
  const files = await relativeFilePaths(source);
  const batchSize = 64;
  for (let offset = 0; offset < files.length; offset += batchSize) {
    await Promise.all(
      files
        .slice(offset, offset + batchSize)
        .map((relative) =>
          cloneFile(path.join(source, relative), path.join(destination, relative)),
        ),
    );
  }
}

async function pathExists(entry) {
  return (await stat(entry).catch(() => undefined)) !== undefined;
}

async function replaceDirectory(source, destination) {
  const previous = `${destination}.previous-${String(process.pid)}`;
  await rm(previous, { recursive: true, force: true });
  if (await pathExists(destination)) {
    await rename(destination, previous);
  }
  try {
    await rename(source, destination);
    await rm(previous, { recursive: true, force: true });
  } catch (error) {
    if ((await pathExists(previous)) && !(await pathExists(destination))) {
      await rename(previous, destination);
    }
    throw error;
  }
}

export async function publishReleaseCache(
  sourcePaths,
  releaseRoot,
  { recipeFingerprint, sourceFingerprint },
  verifySource = async () => undefined,
) {
  const releasesRoot = path.dirname(releaseRoot);
  await mkdir(releasesRoot, { recursive: true });
  const temporaryRoot = await mkdtemp(path.join(releasesRoot, '.release-'));
  const temporaryPaths = releaseInputPaths(temporaryRoot);
  try {
    await Promise.all([
      cloneFile(sourcePaths.mainExecutable, temporaryPaths.mainExecutable),
      cloneFile(sourcePaths.hostExecutable, temporaryPaths.hostExecutable),
      cloneTree(sourcePaths.pluginCatalog, temporaryPaths.pluginCatalog),
      cloneTree(sourcePaths.sidecar, temporaryPaths.sidecar),
    ]);
    const outputHash = await outputFingerprint(temporaryPaths);
    await verifySource();
    await mkdir(path.dirname(temporaryPaths.buildStamp), { recursive: true });
    await writeFile(
      temporaryPaths.buildStamp,
      `${JSON.stringify(
        {
          cacheVersion: PORTABLE_CACHE_VERSION,
          outputFingerprint: outputHash,
          recipeFingerprint,
          sourceFingerprint,
          triple: WINDOWS_X64_TRIPLE,
        },
        null,
        2,
      )}\n`,
    );
    await replaceDirectory(temporaryRoot, releaseRoot);
    return releaseInputPaths(releaseRoot);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}
