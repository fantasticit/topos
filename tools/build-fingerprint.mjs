/**
 * 按**输入内容哈希**决定一步构建要不要重跑。
 *
 * ## 为什么不看时间戳、不看「产物在不在」
 *
 * 本仓真出过这件事：铺包只看 `dist` 在不在、不看新不新，于是装进包里的是上一次手工
 * 构建留下的旧 `dist`，全程不报错（见 `packages/topos-desktop/scripts/prepare-bundle.mjs`
 * 文件头）。时间戳同样不可信：切分支、`git checkout`、拷贝目录都会让它与内容脱钩。
 * 这里只认内容：输入的每个字节、产物的每个字节。
 *
 * ## 失效判据（任何一条不满足就重建）
 *
 *  1. 戳文件读得到、版本对得上；
 *  2. 现在算出来的输入哈希与戳里记的相同——**算不出来（文件读不到、git 失败）一律当变了**；
 *  3. 戳里记的每一份产物都还在，且产物内容哈希与戳里记的相同——产物被删、被手改都会失效。
 *
 * 戳只在构建成功、且构建前后输入哈希一致时才写；开始构建前先删旧戳，中途失败不会留下
 * 一个看起来可信的戳。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, readdirSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, readlink, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** 戳格式版本。判据变了就抬它，旧戳自然全部失效。 */
export const STAMP_VERSION = 1;

/** `--rebuild` 或 `TOPOS_REBUILD=1`：不看戳，照建不误。所有复用戳的入口共用这一个判定。 */
export function rebuildRequested(argv = process.argv.slice(2), env = process.env) {
  return argv.includes('--rebuild') || env.TOPOS_REBUILD === '1';
}

const BATCH = 64;
const MISSING = '<missing>';

/** 把任意 JSON 值按键排序后哈希：同一份内容永远得到同一个摘要。 */
export function hashValues(value) {
  return createHash('sha256')
    .update(JSON.stringify(stable(value)))
    .digest('hex');
}

function stable(value) {
  if (Array.isArray(value)) {
    return value.map(stable);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, stable(value[key])]),
  );
}

/**
 * git 视角下一组路径里的全部文件：已跟踪的，加上未跟踪且未被忽略的。
 *
 * 用 git 枚举是为了与 `.gitignore` 同一口径——`dist/`、`node_modules/` 这些产物与依赖
 * 不该算输入。git 失败直接抛，调用方据此当作「输入变了」。
 */
export function gitVisibleFiles(repoRoot, pathspecs) {
  const done = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...pathspecs],
    { cwd: repoRoot, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 },
  );
  if (done.status !== 0) {
    throw new Error(`git ls-files 失败：${done.stderr?.toString('utf8').trim() ?? ''}`);
  }
  const files = done.stdout.toString('utf8').split('\0').filter(Boolean);
  return [...new Set(files)].sort();
}

async function fileDigest(file) {
  const info = await lstat(file);
  if (info.isSymbolicLink()) {
    return `link:${await readlink(file)}`;
  }
  const hash = createHash('sha256');
  await new Promise((resolve, reject) => {
    const input = createReadStream(file);
    input.on('data', (chunk) => hash.update(chunk));
    input.on('error', reject);
    input.on('end', resolve);
  });
  return hash.digest('hex');
}

/**
 * 一组文件（相对 `base`）的内容摘要。已跟踪但在工作树里被删的文件记成缺失——
 * 「删了」本身是一种状态，与「在」得到不同的摘要；其它读不到的情况直接抛。
 */
export async function hashFileList(base, relatives) {
  const hash = createHash('sha256');
  for (let offset = 0; offset < relatives.length; offset += BATCH) {
    const digests = await Promise.all(
      relatives.slice(offset, offset + BATCH).map(async (relative) => {
        try {
          return await fileDigest(path.join(base, relative));
        } catch (error) {
          if (error?.code === 'ENOENT') {
            return MISSING;
          }
          throw error;
        }
      }),
    );
    digests.forEach((digest, at) => {
      hash.update(relatives[offset + at].replaceAll('\\', '/'));
      hash.update('\0');
      hash.update(digest);
      hash.update('\0');
    });
  }
  return hash.digest('hex');
}

async function treeFiles(root, relative, into) {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  for (const entry of entries) {
    const child = relative === '' ? entry.name : path.join(relative, entry.name);
    if (entry.isDirectory()) {
      await treeFiles(root, child, into);
    } else {
      into.push(child);
    }
  }
}

/**
 * 一组产物（目录或文件，绝对路径）的内容摘要。**任何一项不存在就抛**：
 * 戳记下的产物少了一件，复用就不成立。
 */
export async function hashOutputs(entries) {
  const parts = [];
  for (const entry of [...entries].sort()) {
    const info = await lstat(entry);
    if (info.isDirectory()) {
      const files = [];
      await treeFiles(entry, '', files);
      files.sort();
      parts.push([entry, files.length, await hashFileList(entry, files)]);
    } else {
      parts.push([entry, 1, await fileDigest(entry)]);
    }
  }
  return hashValues(parts);
}

/** 同 {@link hashOutputs}，但缺失的项记成缺失而不是抛——用于「别人的产物」作输入。 */
export async function hashOptionalOutputs(entries) {
  const parts = [];
  for (const entry of [...entries].sort()) {
    parts.push([entry, existsSync(entry) ? await hashOutputs([entry]) : MISSING]);
  }
  return hashValues(parts);
}

/** 工作区包图：`packages/*` 下每个带 `package.json` 的目录。 */
export function workspaceGraph(repoRoot) {
  const graph = new Map();
  const root = path.join(repoRoot, 'packages');
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name, 'package.json');
    if (entry.isDirectory() && existsSync(file)) {
      const manifest = JSON.parse(readFileSync(file, 'utf8'));
      graph.set(manifest.name, { dir: `packages/${entry.name}`, manifest });
    }
  }
  return graph;
}

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

/**
 * 与 `pnpm --filter <根>...` 同一口径的依赖闭包：沿四类依赖里所有 `workspace:` 范围走。
 * 宁多勿少——多算一个包只是多建一次，少算一个就是装进旧产物。
 */
export function workspaceClosure(graph, roots) {
  const selected = new Set();
  const visit = (name) => {
    if (selected.has(name)) {
      return;
    }
    const node = graph.get(name);
    if (node === undefined) {
      throw new Error(`工作区里没有 ${name}`);
    }
    selected.add(name);
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dependency, range] of Object.entries(node.manifest[field] ?? {})) {
        if (String(range).startsWith('workspace:') && graph.has(dependency)) {
          visit(dependency);
        }
      }
    }
  };
  roots.forEach(visit);
  return [...selected].sort();
}

/**
 * 每一步构建都要算进去的仓库级输入：根上的配置文件（不含 `*.md`）、锁文件、补丁与随仓依赖、
 * 发行清单、构建期会调用的 `tools/`（不含测试）。宁多勿少。
 */
export const SHARED_BUILD_PATHSPECS = Object.freeze([
  ':(glob)*',
  ':(exclude,glob)*.md',
  'patches',
  'vendor',
  'distribution',
  'tools',
  ':(exclude,glob)tools/**/*.test.ts',
]);

function toolchain() {
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    nodeEnv: process.env.NODE_ENV ?? null,
  };
}

/** 依赖安装状态：pnpm 写下的安装记录。缺失记成缺失。 */
export function installStateDigest(root) {
  return hashOptionalOutputs([
    path.join(root, 'node_modules', '.modules.yaml'),
    path.join(root, 'node_modules', '.pnpm', 'lock.yaml'),
  ]);
}

/**
 * 以 `roots` 为根的一次构建的输入摘要：闭包内每个包的全部源文件（不含各包顶层 `test/`）、
 * 仓库级输入、`extraPathspecs`、工具链与依赖安装状态。
 *
 * `dependencyDists` 为真时，闭包里**根以外**那些包的 `dist` 也算输入——只建根、读依赖产物
 * 的构建（界面、嵌入产物）需要它；连同依赖一起建的构建（`pnpm --filter <根>...`）不能开它，
 * 否则构建自己改写的 `dist` 会让输入在构建前后不一致，戳永远写不下来。
 */
export async function workspaceBuildInputs(
  root,
  roots,
  extraPathspecs = [],
  { dependencyDists = true } = {},
) {
  const graph = workspaceGraph(root);
  const nodes = workspaceClosure(graph, roots).map((name) => graph.get(name));
  const pathspecs = [
    ...nodes.flatMap(({ dir }) => [dir, `:(exclude)${dir}/test/**`]),
    ...SHARED_BUILD_PATHSPECS,
    ...extraPathspecs,
  ];
  const dependencies = nodes.filter(
    ({ manifest }) => !roots.includes(manifest.name) && typeof manifest.scripts?.build === 'string',
  );
  return hashValues({
    sources: await hashFileList(root, gitVisibleFiles(root, pathspecs)),
    dependencyDists: dependencyDists
      ? await hashOptionalOutputs(dependencies.map(({ dir }) => path.join(root, dir, 'dist')))
      : null,
    toolchain: toolchain(),
    installState: await installStateDigest(root),
  });
}

/** 闭包里带构建脚本的包的 `dist`：`pnpm --filter <根>...` 一次构建的全部产物。 */
export function closureDists(root, roots) {
  const graph = workspaceGraph(root);
  return workspaceClosure(graph, roots)
    .map((name) => graph.get(name))
    .filter(({ manifest }) => typeof manifest.scripts?.build === 'string')
    .map(({ dir }) => path.join(root, dir, 'dist'));
}

async function attempt(compute) {
  try {
    return await compute();
  } catch {
    return undefined;
  }
}

async function readStamp(file) {
  return attempt(async () => JSON.parse(await readFile(file, 'utf8')));
}

async function writeStampAtomically(file, stamp) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${String(process.pid)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(stamp, null, 2)}\n`);
  await rename(temporary, file);
}

async function reusable(stampFile, inputs, outputs) {
  const stamp = await readStamp(stampFile);
  if (stamp?.version !== STAMP_VERSION || typeof stamp.input !== 'string') {
    return undefined;
  }
  const input = await attempt(inputs);
  if (input === undefined || input !== stamp.input) {
    return undefined;
  }
  const output = await attempt(async () => hashOutputs(outputs()));
  return output !== undefined && output === stamp.output ? { input, output } : undefined;
}

/**
 * 跑一步可复用的构建。
 *
 * `inputs` 返回输入摘要（抛错即视为变了）；`outputs` 返回这一步要交付的产物路径；
 * `build` 真正干活。`force` 为真时不看戳、照建不误（`--rebuild` / `TOPOS_REBUILD=1`）。
 * 返回 `{ reused, input, output }`：后一步可以把前一步的摘要拼进自己的输入。
 */
export async function cachedStep({ name, stampFile, inputs, outputs, build, force = false, log }) {
  const say = log ?? ((line) => process.stdout.write(`${line}\n`));
  if (!force) {
    const hit = await reusable(stampFile, inputs, outputs);
    if (hit !== undefined) {
      say(`[增量] ${name}：输入与产物都与上次一致，跳过`);
      return { reused: true, ...hit };
    }
  }
  await rm(stampFile, { force: true });
  const before = await attempt(inputs);
  await build();
  const after = await attempt(inputs);
  const output = await attempt(async () => hashOutputs(outputs()));
  if (before === undefined || before !== after || output === undefined) {
    say(`[增量] ${name}：输入在构建期间变化或无法计算，本次不写戳，下次照常重建`);
    return { reused: false, input: undefined, output };
  }
  await writeStampAtomically(stampFile, { version: STAMP_VERSION, name, input: after, output });
  return { reused: false, input: after, output };
}
