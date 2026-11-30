#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  publishReleaseCache,
  sharedPortableCachePaths,
  sharedPortableCacheRoot,
  withDirectoryLock,
} from './portable-cache.mjs';
import {
  assertPeX64File,
  buildRecipeFingerprint,
  KOFFI_RELATIVE_PATH,
  outputFingerprint,
  portablePaths,
  preparePortableStaging,
  relativeFilePaths,
  reusableBuild,
  sha256File,
  sourceFingerprint,
  validatePortableTree,
  WINDOWS_RELEASE_BUILD_RECIPE,
  WINDOWS_X64_TRIPLE,
} from './portable-package.mjs';

import { BINARY_CONFIG, WINDOWS_EXECUTABLE } from './product-name.mjs';

const desktopRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(desktopRoot, '..', '..');

export function run(
  command,
  args,
  { cwd = desktopRoot, capture = false, discardOutput = false } = {},
) {
  const useShell = process.platform === 'win32' && command === 'pnpm';
  let stdio = 'inherit';
  if (capture) {
    stdio = 'pipe';
  } else if (discardOutput) {
    stdio = ['ignore', 'ignore', 'pipe'];
  }
  const done = spawnSync(command, args, {
    cwd,
    encoding: capture || discardOutput ? 'utf8' : undefined,
    env: process.env,
    shell: useShell,
    stdio,
    // 发行包文件清单会超过 Node 默认的 1 MiB 捕获上限。
    maxBuffer: 64 * 1024 * 1024,
  });
  if (done.status !== 0) {
    const detail = capture || discardOutput ? done.stderr.trim() : '';
    throw new Error(
      `${command} ${args.join(' ')} 失败（退出码 ${String(done.status ?? 'null')}）${detail ? `：${detail}` : ''}`,
    );
  }
  return capture ? done.stdout : '';
}

function optionsOf(args) {
  const unknown = args.filter((arg) => arg !== '--rebuild');
  if (unknown.length > 0) {
    throw new Error(`不支持的参数：${unknown.join(' ')}`);
  }
  return { rebuild: args.includes('--rebuild') };
}

function assertHostPlatform() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Windows x64 免安装包只能在 Windows x64 环境原生构建');
  }
  run('tar.exe', ['--version'], { capture: true });
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

async function fileExists(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

async function buildOutputsExist(paths) {
  return (
    await Promise.all([
      fileExists(paths.mainExecutable),
      fileExists(paths.hostExecutable),
      fileExists(path.join(paths.sidecar, 'bin', 'topos-host.mjs')),
      fileExists(path.join(paths.sidecar, 'sidecar.json')),
      fileExists(path.join(paths.tauriRoot, KOFFI_RELATIVE_PATH)),
    ])
  ).every(Boolean);
}

async function validateBuildOutputs(paths) {
  const stamp = await readJson(path.join(paths.sidecar, 'sidecar.json'));
  if (stamp?.triple !== WINDOWS_X64_TRIPLE) {
    throw new Error(
      `sidecar 目标三元组应为 ${WINDOWS_X64_TRIPLE}，实际为 ${String(stamp?.triple)}`,
    );
  }
  await Promise.all([
    assertPeX64File(paths.mainExecutable, { dll: false, subsystem: 'gui' }, '桌面主程序'),
    assertPeX64File(paths.hostExecutable, { dll: false, subsystem: 'console' }, 'Node 宿主'),
    assertPeX64File(
      path.join(paths.tauriRoot, KOFFI_RELATIVE_PATH),
      { dll: true },
      'koffi 原生模块',
    ),
  ]);
}

const BUILD_ENVIRONMENT_KEYS = new Set([
  'AR',
  'CC',
  'CFLAGS',
  'CL',
  'CXX',
  'CXXFLAGS',
  'INCLUDE',
  'LDFLAGS',
  'LIB',
  'LINK',
  'NODE_OPTIONS',
  'RUSTC',
  'RUSTC_WRAPPER',
  'RUSTC_WORKSPACE_WRAPPER',
  'RUSTDOCFLAGS',
  'RUSTFLAGS',
  'RUSTUP_TOOLCHAIN',
  'SOURCE_DATE_EPOCH',
  'VCINSTALLDIR',
  'WINDOWSSDKDIR',
]);
const BUILD_ENVIRONMENT_PREFIXES = [
  'AR_',
  'CARGO_BUILD_',
  'CARGO_ENCODED_',
  'CARGO_HOME',
  'CARGO_PROFILE_',
  'CARGO_TARGET_',
  'CC_',
  'CFLAGS_',
  'CXX_',
  'CXXFLAGS_',
  'RUSTUP_',
  'TAURI_',
  'VSCMD_',
  'VCTOOLS',
  'WINDOWSSDK',
];
const OVERRIDDEN_BUILD_ENVIRONMENT_KEYS = new Set([
  'CARGO_TARGET_DIR',
  'TOPOS_TARGET_TRIPLE',
  'VSCMD_START_DIR',
]);

function releaseBuildEnvironment(environment = process.env) {
  return Object.fromEntries(
    Object.entries(environment)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name.toUpperCase(), value])
      .filter(
        ([name]) =>
          !OVERRIDDEN_BUILD_ENVIRONMENT_KEYS.has(name) &&
          (BUILD_ENVIRONMENT_KEYS.has(name) ||
            BUILD_ENVIRONMENT_PREFIXES.some((prefix) => name.startsWith(prefix))),
      )
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

async function currentRecipeFingerprint() {
  const nodeExecutable = path.resolve(process.env.TOPOS_NODE_BINARY ?? process.execPath);
  const rustcExecutable = process.env.RUSTC ?? 'rustc';
  return buildRecipeFingerprint({
    buildEnvironment: releaseBuildEnvironment(),
    nodeExecutable,
    toolIdentities: {
      cargo: run('cargo', ['--version', '--verbose'], { capture: true }).trim(),
      node: run(nodeExecutable, ['--version'], { capture: true }).trim(),
      pnpm: run('pnpm', ['--version'], { capture: true }).trim(),
      rustc: run(rustcExecutable, ['--version', '--verbose'], { capture: true }).trim(),
      tauri: run('pnpm', ['exec', 'tauri', '--version'], { capture: true }).trim(),
    },
  });
}

function gitCommonDirectory() {
  const common = run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: repoRoot,
    capture: true,
  }).trim();
  if (common === '') {
    throw new Error('无法确定 Git common directory');
  }
  return path.resolve(repoRoot, common);
}

export async function rebuildRelease(paths, cargoTarget, build = run) {
  process.stdout.write('[package-portable] 重建 Windows x64 Release\n');
  await mkdir(path.join(paths.desktopRoot, '.build-stamps'), { recursive: true });
  await writeFile(
    path.join(paths.desktopRoot, '.build-stamps/product-name.conf.json'),
    BINARY_CONFIG,
  );
  await rm(paths.binaries, { recursive: true, force: true });
  const previousTriple = process.env.TOPOS_TARGET_TRIPLE;
  const previousCargoTarget = process.env.CARGO_TARGET_DIR;
  process.env.TOPOS_TARGET_TRIPLE = WINDOWS_X64_TRIPLE;
  process.env.CARGO_TARGET_DIR = cargoTarget;
  try {
    build(WINDOWS_RELEASE_BUILD_RECIPE.command, WINDOWS_RELEASE_BUILD_RECIPE.args, {
      cwd: paths.desktopRoot,
    });
  } finally {
    if (previousTriple === undefined) {
      delete process.env.TOPOS_TARGET_TRIPLE;
    } else {
      process.env.TOPOS_TARGET_TRIPLE = previousTriple;
    }
    if (previousCargoTarget === undefined) {
      delete process.env.CARGO_TARGET_DIR;
    } else {
      process.env.CARGO_TARGET_DIR = previousCargoTarget;
    }
  }
  return {
    ...paths,
    mainExecutable: path.join(cargoTarget, WINDOWS_X64_TRIPLE, 'release', WINDOWS_EXECUTABLE),
  };
}

async function releaseIsReusable(paths, sourceHash, recipeHash) {
  const stamp = await readJson(paths.buildStamp);
  const hasOutputs = await buildOutputsExist(paths);
  const outputHash = hasOutputs ? await outputFingerprint(paths) : undefined;
  if (outputHash === undefined || !reusableBuild(stamp, sourceHash, outputHash, recipeHash)) {
    return false;
  }
  await validateBuildOutputs(paths);
  return true;
}

async function publishedRelease(sourcePaths, cache, sourceHash, recipeHash, verifySource) {
  const release = await publishReleaseCache(
    sourcePaths,
    cache.releaseRoot,
    {
      recipeFingerprint: recipeHash,
      sourceFingerprint: sourceHash,
    },
    verifySource,
  );
  if (!(await releaseIsReusable(release, sourceHash, recipeHash))) {
    throw new Error('共享 Release 缓存发布后校验失败');
  }
  return release;
}

async function ensureRelease(paths, cache, sourceHash, recipeHash, rebuild, verifySource) {
  if (!rebuild && (await releaseIsReusable(cache.release, sourceHash, recipeHash))) {
    process.stdout.write('[package-portable] 复用跨 worktree 共享 Release\n');
    return { build: 'reused', release: cache.release };
  }
  if (!rebuild && (await releaseIsReusable(paths, sourceHash, recipeHash))) {
    process.stdout.write('[package-portable] 将当前 worktree 的有效 Release 迁移到共享缓存\n');
    const release = await publishedRelease(paths, cache, sourceHash, recipeHash, verifySource);
    return { build: 'reused', release };
  }
  const built = await rebuildRelease(paths, cache.cargoTarget);
  await validateBuildOutputs(built);
  const release = await publishedRelease(built, cache, sourceHash, recipeHash, verifySource);
  return { build: 'rebuilt', release };
}

function packagingPaths(paths, release) {
  return {
    ...paths,
    hostExecutable: release.hostExecutable,
    mainExecutable: release.mainExecutable,
    pluginCatalog: release.pluginCatalog,
    sidecar: release.sidecar,
    tauriRoot: release.tauriRoot,
  };
}

function requiredArchiveEntries(folderName) {
  const root = folderName.replaceAll('\\', '/');
  return [
    `${root}/${WINDOWS_EXECUTABLE}`,
    `${root}/topos-host.exe`,
    `${root}/sidecar/bin/topos-host.mjs`,
    `${root}/sidecar/sidecar.json`,
    `${root}/plugin-catalog/plugin-catalog.json`,
    `${root}/${KOFFI_RELATIVE_PATH.replaceAll('\\', '/')}`,
    `${root}/使用说明.txt`,
  ];
}

export async function expectedArchiveEntries(paths) {
  const root = paths.folderName.replaceAll('\\', '/');
  const sidecarFiles = await relativeFilePaths(paths.sidecar);
  const pluginFiles = await relativeFilePaths(paths.pluginCatalog);
  return [
    `${root}/${WINDOWS_EXECUTABLE}`,
    `${root}/topos-host.exe`,
    `${root}/使用说明.txt`,
    ...sidecarFiles.map((relative) => `${root}/sidecar/${relative}`),
    ...pluginFiles.map((relative) => `${root}/plugin-catalog/${relative}`),
  ].sort((left, right) => left.localeCompare(right));
}

async function assertArchiveEntries(archive, expectedEntries) {
  const entries = new Set(
    run('tar.exe', ['-tf', archive], { capture: true })
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((entry) => entry.replace(/^\.\//u, ''))
      .filter((entry) => !entry.endsWith('/')),
  );
  const expected = new Set(expectedEntries);
  const missing = expectedEntries.filter((entry) => !entries.has(entry));
  const extra = [...entries].filter((entry) => !expected.has(entry));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `ZIP 文件清单与打包输入不一致。缺少：${missing.join(', ') || '无'}；多出：${extra.join(', ') || '无'}。请执行 pnpm --filter topos-desktop package:portable --rebuild。`,
    );
  }
}

async function assertSameFile(expected, actual, label) {
  const [expectedHash, actualHash] = await Promise.all([sha256File(expected), sha256File(actual)]);
  if (expectedHash !== actualHash) {
    throw new Error(`ZIP 中的${label}与打包输入不一致：${actual}`);
  }
}

export async function validateArchive(archive, paths, staged, expectedEntries) {
  await assertArchiveEntries(archive, expectedEntries);
  run('tar.exe', ['-xOf', archive], { discardOutput: true });
  const verifyRoot = await mkdtemp(path.join(paths.outputRoot, '.verify-'));
  try {
    run('tar.exe', ['-xf', archive, '-C', verifyRoot, ...requiredArchiveEntries(paths.folderName)]);
    const extracted = path.join(verifyRoot, paths.folderName);
    await validatePortableTree(extracted);
    await Promise.all([
      assertPeX64File(
        path.join(extracted, WINDOWS_EXECUTABLE),
        { dll: false, subsystem: 'gui' },
        'ZIP 中的桌面主程序',
      ),
      assertPeX64File(
        path.join(extracted, 'topos-host.exe'),
        {
          dll: false,
          subsystem: 'console',
        },
        'ZIP 中的 Node 宿主',
      ),
      assertPeX64File(
        path.join(extracted, KOFFI_RELATIVE_PATH),
        { dll: true },
        'ZIP 中的 koffi 原生模块',
      ),
      assertSameFile(
        path.join(staged, WINDOWS_EXECUTABLE),
        path.join(extracted, WINDOWS_EXECUTABLE),
        '桌面主程序',
      ),
      assertSameFile(
        path.join(staged, 'topos-host.exe'),
        path.join(extracted, 'topos-host.exe'),
        'Node 宿主',
      ),
      assertSameFile(
        path.join(staged, '使用说明.txt'),
        path.join(extracted, '使用说明.txt'),
        '使用说明',
      ),
      assertSameFile(
        path.join(paths.sidecar, 'bin', 'topos-host.mjs'),
        path.join(extracted, 'sidecar', 'bin', 'topos-host.mjs'),
        'sidecar 入口',
      ),
      assertSameFile(
        path.join(paths.sidecar, 'sidecar.json'),
        path.join(extracted, 'sidecar', 'sidecar.json'),
        'sidecar 构建信息',
      ),
      assertSameFile(
        path.join(paths.tauriRoot, KOFFI_RELATIVE_PATH),
        path.join(extracted, KOFFI_RELATIVE_PATH),
        'koffi 原生模块',
      ),
    ]);
  } finally {
    await rm(verifyRoot, { recursive: true, force: true });
  }
}

async function publishArchive(temporaryArchive, archive) {
  const previous = `${archive}.previous`;
  await rm(previous, { force: true });
  if (existsSync(archive)) {
    await rename(archive, previous);
  }
  try {
    await rename(temporaryArchive, archive);
    await rm(previous, { force: true });
  } catch (error) {
    if (existsSync(previous) && !existsSync(archive)) {
      await rename(previous, archive);
    }
    throw error;
  }
}

async function makeArchive(paths, version) {
  const stagingRoot = await mkdtemp(path.join(paths.outputRoot, '.staging-'));
  const temporaryArchive = path.join(
    paths.outputRoot,
    `.${paths.folderName}.${String(process.pid)}.zip`,
  );
  let staged;
  try {
    const archiveEntries = await expectedArchiveEntries(paths);
    staged = await preparePortableStaging({
      folderName: paths.folderName,
      hostExecutable: paths.hostExecutable,
      mainExecutable: paths.mainExecutable,
      pluginCatalog: paths.pluginCatalog,
      sidecar: paths.sidecar,
      stagingRoot,
      version,
    });
    await validatePortableTree(staged);
    run('tar.exe', ['-a', '-c', '-f', temporaryArchive, '-L', '-C', stagingRoot, paths.folderName]);
    await validateArchive(temporaryArchive, paths, staged, archiveEntries);
    await publishArchive(temporaryArchive, paths.archive);
  } finally {
    if (staged !== undefined) {
      await unlink(path.join(staged, 'sidecar')).catch(() => undefined);
      await unlink(path.join(staged, 'plugin-catalog')).catch(() => undefined);
    }
    await rm(stagingRoot, { recursive: true, force: true });
    await rm(temporaryArchive, { force: true });
  }
}

async function main() {
  const startedAt = Date.now();
  const options = optionsOf(process.argv.slice(2));
  assertHostPlatform();
  const config = await readJson(path.join(desktopRoot, 'src-tauri', 'tauri.conf.json'));
  const version = config?.version;
  if (typeof version !== 'string' || version.trim() === '') {
    throw new Error('tauri.conf.json 缺少有效版本号');
  }
  const paths = portablePaths(desktopRoot, version);
  await mkdir(paths.outputRoot, { recursive: true });
  const commonDirectory = gitCommonDirectory();
  const sharedCache = sharedPortableCacheRoot(commonDirectory);
  process.stdout.write(`[package-portable] 共享缓存：${sharedCache.root}\n`);
  let build;
  await withDirectoryLock(sharedCache.lock, async () => {
    process.stdout.write('[package-portable] 计算源码指纹\n');
    const [sourceHash, recipeHash] = await Promise.all([
      sourceFingerprint(repoRoot),
      currentRecipeFingerprint(),
    ]);
    const cache = sharedPortableCachePaths(commonDirectory, sourceHash, recipeHash);
    const verifySource = async () => {
      if ((await sourceFingerprint(repoRoot)) !== sourceHash) {
        throw new Error('打包期间源码发生变化，请等待修改完成后重试');
      }
    };
    const ensured = await ensureRelease(
      paths,
      cache,
      sourceHash,
      recipeHash,
      options.rebuild,
      verifySource,
    );
    build = ensured.build;
    await verifySource();
    process.stdout.write('[package-portable] 创建并校验 ZIP\n');
    await makeArchive(packagingPaths(paths, ensured.release), version);
    const archiveInfo = await stat(paths.archive);
    const archiveHash = await sha256File(paths.archive);
    process.stdout.write(`PORTABLE_ARCHIVE=${paths.archive}\n`);
    process.stdout.write(`PORTABLE_BYTES=${String(archiveInfo.size)}\n`);
    process.stdout.write(`PORTABLE_SHA256=${archiveHash.toUpperCase()}\n`);
    process.stdout.write(`PORTABLE_BUILD=${build.toUpperCase()}\n`);
    process.stdout.write(`PORTABLE_DURATION_MS=${String(Date.now() - startedAt)}\n`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[package-portable] 失败：${message}\n`);
    process.exitCode = 1;
  });
}
