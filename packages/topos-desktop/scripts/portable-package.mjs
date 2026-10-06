import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import {
  copyFile,
  link,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import {
  catalogRequiresLegacyOwnershipRelease,
  LEGACY_OWNERSHIP_RELEASE_FILES,
} from './stage-legacy-ownership-release.mjs';

export const WINDOWS_X64_TRIPLE = 'x86_64-pc-windows-msvc';
export const PORTABLE_CACHE_VERSION = 3;
export const WINDOWS_RELEASE_BUILD_RECIPE = Object.freeze({
  command: 'pnpm',
  args: Object.freeze(['exec', 'tauri', 'build', '--target', WINDOWS_X64_TRIPLE, '--no-bundle']),
  targetTriple: WINDOWS_X64_TRIPLE,
});

function repositoryLocalGitEnvironment(environment = process.env) {
  return Object.fromEntries(
    Object.entries(environment).filter(([name]) => !name.startsWith('GIT_')),
  );
}
export const KOFFI_RELATIVE_PATH = path.join(
  'sidecar',
  'node_modules',
  '@koromix',
  'koffi-win32-x64',
  'win32_x64',
  'koffi.node',
);

const PE_SIGNATURE = Buffer.from([0x50, 0x45, 0x00, 0x00]);
const PE32_PLUS_MAGIC = 0x020b;
const X86_64_MACHINE = 0x8664;
const DLL_CHARACTERISTIC = 0x2000;
const SUBSYSTEMS = new Map([
  [2, 'gui'],
  [3, 'console'],
]);
const MANIFEST_BUILD_FIELDS = [
  'bin',
  'cpu',
  'dependencies',
  'devDependencies',
  'engines',
  'exports',
  'files',
  'main',
  'module',
  'name',
  'optionalDependencies',
  'os',
  'overrides',
  'packageManager',
  'peerDependencies',
  'pnpm',
  'type',
  'version',
];

export function releaseInputPaths(tauriRoot) {
  const absoluteTauriRoot = path.resolve(tauriRoot);
  const outputRoot = path.join(absoluteTauriRoot, 'target', 'portable');
  return {
    binaries: path.join(absoluteTauriRoot, 'binaries'),
    buildStamp: path.join(outputRoot, 'windows-x64-build-stamp.json'),
    hostExecutable: path.join(
      absoluteTauriRoot,
      'binaries',
      `topos-host-${WINDOWS_X64_TRIPLE}.exe`,
    ),
    mainExecutable: path.join(
      absoluteTauriRoot,
      'target',
      WINDOWS_X64_TRIPLE,
      'release',
      'topos-desktop.exe',
    ),
    outputRoot,
    pluginCatalog: path.join(absoluteTauriRoot, 'plugin-catalog'),
    sidecar: path.join(absoluteTauriRoot, 'sidecar'),
    tauriRoot: absoluteTauriRoot,
  };
}

export function portablePaths(desktopRoot, version) {
  const absoluteDesktopRoot = path.resolve(desktopRoot);
  const tauriRoot = path.join(absoluteDesktopRoot, 'src-tauri');
  const release = releaseInputPaths(tauriRoot);
  const folderName = `小搭-${version}-windows-x64-portable`;
  return {
    ...release,
    archive: path.join(release.outputRoot, `${folderName}.zip`),
    desktopRoot: absoluteDesktopRoot,
    folderName,
  };
}

export function reusableBuild(stamp, sourceFingerprint, outputFingerprint, recipeFingerprint) {
  return (
    stamp?.cacheVersion === PORTABLE_CACHE_VERSION &&
    stamp?.sourceFingerprint === sourceFingerprint &&
    stamp?.outputFingerprint === outputFingerprint &&
    stamp?.recipeFingerprint === recipeFingerprint
  );
}

function subsystemName(value) {
  return SUBSYSTEMS.get(value) ?? `unknown-${String(value)}`;
}

export function assertPeX64(binary, expected = {}) {
  if (binary.length < 0x40 || binary.subarray(0, 2).toString('ascii') !== 'MZ') {
    throw new Error('文件不是 Windows PE：缺少 MZ 文件头');
  }
  const peOffset = binary.readUInt32LE(0x3c);
  const optionalOffset = peOffset + 24;
  const requiredLength = optionalOffset + 70;
  if (peOffset < 0x40 || requiredLength > binary.length) {
    throw new Error('Windows PE 文件头不完整');
  }
  if (!binary.subarray(peOffset, peOffset + PE_SIGNATURE.length).equals(PE_SIGNATURE)) {
    throw new Error('文件不是 Windows PE：缺少 PE 签名');
  }
  if (binary.readUInt16LE(peOffset + 4) !== X86_64_MACHINE) {
    throw new Error('Windows PE 的处理器架构不是 x86-64');
  }
  if (binary.readUInt16LE(optionalOffset) !== PE32_PLUS_MAGIC) {
    throw new Error('Windows PE 不是 PE32+ 64 位格式');
  }
  const dll = (binary.readUInt16LE(peOffset + 22) & DLL_CHARACTERISTIC) !== 0;
  const subsystem = subsystemName(binary.readUInt16LE(optionalOffset + 68));
  if (expected.dll !== undefined && dll !== expected.dll) {
    throw new Error(expected.dll ? 'Windows PE 不是 DLL' : 'Windows PE 不应是 DLL');
  }
  if (expected.subsystem !== undefined && subsystem !== expected.subsystem) {
    throw new Error(`Windows PE 子系统应为 ${expected.subsystem}，实际为 ${subsystem}`);
  }
  return { dll, subsystem };
}

export async function assertPeX64File(file, expected = {}, role = '二进制文件') {
  let handle;
  try {
    handle = await open(file, 'r');
    const dosHeader = Buffer.alloc(0x40);
    await handle.read(dosHeader, 0, dosHeader.length, 0);
    if (dosHeader.subarray(0, 2).toString('ascii') !== 'MZ') {
      throw new Error('文件不是 Windows PE：缺少 MZ 文件头');
    }
    const peOffset = dosHeader.readUInt32LE(0x3c);
    if (peOffset < 0x40 || peOffset > 1024 * 1024) {
      throw new Error('Windows PE 文件头偏移无效');
    }
    const binary = Buffer.alloc(peOffset + 24 + 70);
    dosHeader.copy(binary);
    await handle.read(binary, 0x40, binary.length - 0x40, 0x40);
    return assertPeX64(binary, expected);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${role}校验失败：${file}。原因：${reason}。处理方法：确认已安装 Windows x64 构建依赖，然后执行 pnpm --filter topos-desktop package:portable --rebuild。`,
      { cause: error },
    );
  } finally {
    await handle?.close();
  }
}

async function linkOrCopy(source, destination) {
  try {
    await link(source, destination);
  } catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES'].includes(error?.code)) {
      throw error;
    }
    await copyFile(source, destination);
  }
}

function portableReadme(version) {
  return [
    `小搭 ${version} Windows x64 免安装版`,
    '',
    '使用方法：',
    '1. 请先完整解压 ZIP 压缩包。',
    '2. 双击“小搭.exe”启动应用。',
    '3. 请勿单独移动或复制“小搭.exe”；同目录的“topos-host.exe”、“sidecar”和“plugin-catalog”目录都是运行必需文件。',
    '4. 本版本未进行代码签名。Windows SmartScreen 可能显示风险提示，可选择“更多信息”后继续运行。',
    '5. 如需卸载，退出应用后删除整个解压目录即可；本版本不会出现在“添加或删除程序”中。',
    '',
  ].join('\n');
}

export async function preparePortableStaging({
  stagingRoot,
  folderName,
  mainExecutable,
  hostExecutable,
  pluginCatalog,
  sidecar,
  version,
}) {
  const staged = path.join(stagingRoot, folderName);
  await mkdir(staged, { recursive: true });
  await Promise.all([
    linkOrCopy(mainExecutable, path.join(staged, '小搭.exe')),
    linkOrCopy(hostExecutable, path.join(staged, 'topos-host.exe')),
    writeFile(path.join(staged, '使用说明.txt'), portableReadme(version)),
  ]);
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  await Promise.all([
    symlink(path.resolve(sidecar), path.join(staged, 'sidecar'), linkType),
    symlink(path.resolve(pluginCatalog), path.join(staged, 'plugin-catalog'), linkType),
  ]);
  return staged;
}

async function assertFile(file, label) {
  let info;
  try {
    info = await stat(file);
  } catch {
    throw new Error(`免安装包缺少${label}：${file}`);
  }
  if (!info.isFile()) {
    throw new Error(`免安装包的${label}不是文件：${file}`);
  }
}

export async function validatePortableTree(root) {
  const catalogFile = path.join(root, 'plugin-catalog', 'plugin-catalog.json');
  const required = [
    ['主程序', path.join(root, '小搭.exe')],
    ['Node 宿主', path.join(root, 'topos-host.exe')],
    ['sidecar 入口', path.join(root, 'sidecar', 'bin', 'topos-host.mjs')],
    ['sidecar 构建信息', path.join(root, 'sidecar', 'sidecar.json')],
    ['插件目录清单', catalogFile],
    ['koffi 原生模块', path.join(root, KOFFI_RELATIVE_PATH)],
    ['使用说明', path.join(root, '使用说明.txt')],
  ];
  await Promise.all(required.map(([label, file]) => assertFile(file, label)));
  const catalog = JSON.parse(await readFile(catalogFile, 'utf8'));
  if (catalogRequiresLegacyOwnershipRelease(catalog)) {
    await Promise.all(
      LEGACY_OWNERSHIP_RELEASE_FILES.map((name) =>
        assertFile(path.join(root, 'plugin-catalog', 'compat', name), `历史所有权发行资产 ${name}`),
      ),
    );
  }
  const stamp = JSON.parse(await readFile(path.join(root, 'sidecar', 'sidecar.json'), 'utf8'));
  if (stamp.triple !== WINDOWS_X64_TRIPLE) {
    throw new Error(`sidecar 目标三元组应为 ${WINDOWS_X64_TRIPLE}，实际为 ${String(stamp.triple)}`);
  }
  return stamp;
}

function rejectLinkedEntry(entry) {
  throw new Error(
    `打包输入包含不允许的符号链接或目录联接：${entry}。请移除该联接后重新执行 pnpm --filter topos-desktop package:portable --rebuild。`,
  );
}

async function listedDirectory(entry, excludedDirectories, files) {
  const children = await readdir(entry, { withFileTypes: true });
  await Promise.all(
    children.map(async (child) => {
      const childPath = path.join(entry, child.name);
      if (child.isSymbolicLink()) {
        rejectLinkedEntry(childPath);
      }
      if (child.isFile()) {
        files.push(childPath);
        return;
      }
      if (child.isDirectory() && !excludedDirectories.has(child.name)) {
        await listedDirectory(childPath, excludedDirectories, files);
      }
    }),
  );
}

async function listedFiles(entry, excludedDirectories, files) {
  const info = await lstat(entry);
  if (info.isSymbolicLink()) {
    rejectLinkedEntry(entry);
  }
  if (info.isFile()) {
    files.push(entry);
    return;
  }
  if (info.isDirectory() && !excludedDirectories.has(path.basename(entry))) {
    await listedDirectory(entry, excludedDirectories, files);
  }
}

export async function relativeFilePaths(root) {
  const absoluteRoot = path.resolve(root);
  const files = [];
  await listedFiles(absoluteRoot, new Set(), files);
  return files
    .map((file) => path.relative(absoluteRoot, file).replaceAll('\\', '/'))
    .sort((left, right) => left.localeCompare(right));
}

async function updateHashFromFile(hash, file) {
  await new Promise((resolve, reject) => {
    const input = createReadStream(file);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('error', reject);
    input.on('end', resolve);
  });
}

export async function sha256File(file) {
  const hash = createHash('sha256');
  await updateHashFromFile(hash, file);
  return hash.digest('hex');
}

export async function buildRecipeFingerprint({
  buildEnvironment = {},
  nodeExecutable,
  toolIdentities,
  recipe = WINDOWS_RELEASE_BUILD_RECIPE,
}) {
  const hash = createHash('sha256');
  hash.update(`portable-cache-v${String(PORTABLE_CACHE_VERSION)}\0`);
  hash.update(JSON.stringify(stableValue(recipe)));
  hash.update('\0');
  hash.update(JSON.stringify(stableValue(toolIdentities)));
  hash.update('\0');
  hash.update(JSON.stringify(stableValue(buildEnvironment)));
  hash.update('\0');
  hash.update(await sha256File(nodeExecutable));
  return hash.digest('hex');
}

export async function fingerprintPaths(entries, base, excludedDirectories = new Set()) {
  const files = [];
  for (const entry of entries) {
    await listedFiles(entry, excludedDirectories, files);
  }
  files.sort((left, right) => left.localeCompare(right));
  const hash = createHash('sha256');
  const batchSize = 64;
  for (let offset = 0; offset < files.length; offset += batchSize) {
    const batch = await Promise.all(
      files.slice(offset, offset + batchSize).map(async (file) => ({
        digest: await sha256File(file),
        relative: path.relative(base, file).replaceAll('\\', '/'),
      })),
    );
    for (const file of batch) {
      hash.update(file.relative);
      hash.update('\0');
      hash.update(file.digest);
      hash.update('\0');
    }
  }
  return hash.digest('hex');
}

function stableValue(value) {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stableValue(value[key])]),
  );
}

function manifestBuildView(manifest) {
  const selected = Object.fromEntries(
    MANIFEST_BUILD_FIELDS.filter((key) => manifest[key] !== undefined).map((key) => [
      key,
      manifest[key],
    ]),
  );
  if (manifest.scripts?.build !== undefined) {
    selected.scripts = { build: manifest.scripts.build };
  }
  return stableValue(selected);
}

async function buildManifestState(root) {
  const manifests = [['package.json', path.join(root, 'package.json')]];
  const packageRoot = path.join(root, 'packages');
  for (const child of (await readdir(packageRoot, { withFileTypes: true })).sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    if (child.isDirectory()) {
      const relative = path.join('packages', child.name, 'package.json');
      const file = path.join(root, relative);
      if (await stat(file).catch(() => undefined)) {
        manifests.push([relative, file]);
      }
    }
  }
  const state = [];
  for (const [relative, file] of manifests) {
    const manifest = JSON.parse(await readFile(file, 'utf8'));
    state.push([relative.replaceAll('\\', '/'), manifestBuildView(manifest)]);
  }
  return state;
}

export async function sourceFingerprint(repoRoot) {
  const root = path.resolve(repoRoot);
  const pathspec = [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'packages',
    ':(exclude)package.json',
    ':(exclude)packages/*/package.json',
    ':(exclude)packages/*/test/**',
    ':(exclude)packages/topos-desktop/scripts/portable-cache.mjs',
    ':(exclude)packages/topos-desktop/scripts/package-portable.mjs',
    ':(exclude)packages/topos-desktop/scripts/portable-package.mjs',
  ];
  const git = (args) => {
    const done = spawnSync('git', args, {
      cwd: root,
      encoding: 'buffer',
      env: repositoryLocalGitEnvironment(),
    });
    if (done.status !== 0) {
      throw new Error(done.stderr.toString('utf8').trim() || `git ${args.join(' ')} 执行失败`);
    }
    return done.stdout;
  };
  const tracked = git(['ls-files', '-s', '-z', '--', ...pathspec]);
  const changes = git(['diff', '--binary', '--no-ext-diff', 'HEAD', '--', ...pathspec]);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...pathspec])
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .sort();
  const hash = createHash('sha256');
  hash.update(tracked);
  hash.update(changes);
  hash.update(JSON.stringify(await buildManifestState(root)));
  for (const relative of untracked) {
    hash.update(relative.replaceAll('\\', '/'));
    hash.update('\0');
    await updateHashFromFile(hash, path.join(root, relative));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export async function outputFingerprint(paths) {
  return fingerprintPaths(
    [paths.mainExecutable, paths.hostExecutable, paths.pluginCatalog, paths.sidecar],
    paths.tauriRoot,
  );
}
