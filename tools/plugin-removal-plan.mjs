/**
 * 删包终验的**纯计算**一半：读 workspace 依赖图、算删除闭包、裁剪发行清单与别名、
 * 从命令输出里定位第一处失败。全部是「输入文本/对象 → 输出文本/对象」，不碰进程与 git，
 * 好让用例在合成的迷你 workspace 上逐条钉住。编排（一次性 worktree、跑命令）在
 * `verify-plugin-removal.mjs`。
 *
 * 这里不点名任何具体插件：插件 = `package.json` 里带 `toposPlugin` 清单的工作区包。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** 平台五包：闭包触及它们即判失败，删包后要单独跑它们的测试。 */
export const PLATFORM_PACKAGES = Object.freeze([
  '@topos/core',
  '@topos/host',
  '@topos/app',
  '@topos/cli',
  'topos-desktop',
]);

/** 跨包验收包：依赖所有插件，但不进构建集合——删包时只裁掉它对被删包的依赖。 */
export const EXEMPT_PACKAGES = Object.freeze(['@topos/plugin-acceptance']);

/** 发行清单相对仓库根的位置。 */
export const BUNDLES_FILE = 'distribution/topos-plugin-bundles.json';

/** `package.json` 里各依赖字段对应的依赖类别。 */
const DEPENDENCY_FIELDS = Object.freeze({
  dependencies: 'production',
  peerDependencies: 'production',
  devDependencies: 'development',
  optionalDependencies: 'optional',
});

/** 读 `pnpm-workspace.yaml` 的 `packages:` 列表（只支持本仓用到的 `dir/*` 与字面目录两种）。 */
function workspaceGlobs(root) {
  const text = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
  const globs = [];
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) {
      inPackages = line.startsWith('packages:');
      continue;
    }
    const item = inPackages ? /^\s*-\s*['"]?([^'"#\s]+)['"]?/.exec(line) : null;
    if (item?.[1] !== undefined) {
      globs.push(item[1]);
    }
  }
  return globs;
}

function directoriesOf(root, glob) {
  if (!glob.endsWith('/*')) {
    return [glob];
  }
  const base = glob.slice(0, -2);
  const absolute = path.join(root, base);
  if (!existsSync(absolute)) {
    return [];
  }
  return readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.posix.join(base, entry.name));
}

/** 一个工作区包：名字、相对目录、是否插件，以及它对其它工作区包的依赖（按类别）。 */
function packageRecord(root, dir) {
  const file = path.join(root, dir, 'package.json');
  if (!existsSync(file)) {
    return undefined;
  }
  const json = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof json.name !== 'string') {
    return undefined;
  }
  const dependencies = {};
  for (const [field, kind] of Object.entries(DEPENDENCY_FIELDS)) {
    for (const name of Object.keys(json[field] ?? {})) {
      dependencies[name] ??= kind;
      // 同一个依赖同时出现在多个字段时，取最强的那一类：production > development > optional。
      if (kind === 'production' || (kind === 'development' && dependencies[name] === 'optional')) {
        dependencies[name] = kind;
      }
    }
  }
  return {
    name: json.name,
    dir,
    plugin: typeof json.toposPlugin === 'object' && json.toposPlugin !== null,
    dependencies,
  };
}

/** 读整个 workspace，得到所有工作区包；依赖里只留指向工作区包的边。 */
export function readWorkspace(root) {
  const records = workspaceGlobs(root)
    .flatMap((glob) => directoriesOf(root, glob))
    .map((dir) => packageRecord(root, dir))
    .filter((record) => record !== undefined);
  const names = new Set(records.map((record) => record.name));
  return records.map((record) => ({
    ...record,
    dependencies: Object.fromEntries(
      Object.entries(record.dependencies).filter(([name]) => names.has(name)),
    ),
  }));
}

function classifyDependent(pkg, kind, policy) {
  if (policy.exempt.has(pkg.name)) {
    return 'exempt';
  }
  if (kind === 'optional') {
    return 'degraded';
  }
  if (!policy.closure) {
    return 'dangling';
  }
  return policy.platform.has(pkg.name) || !pkg.plugin ? 'blocker' : 'removed';
}

function validateTargets(byName, targets) {
  const errors = [];
  for (const target of targets) {
    const pkg = byName.get(target);
    if (pkg === undefined) {
      errors.push(`${target} 不是工作区包`);
    } else if (!pkg.plugin) {
      errors.push(`${target} 不是插件包（package.json 没有 toposPlugin 清单）`);
    }
  }
  return errors;
}

/**
 * 删除计划。
 *
 * - 生产依赖与开发依赖：依赖者若是插件，`closure` 时一并删除（传递）；不开 `closure` 时记为
 *   悬空依赖，原样留着，让安装/构建如实失败。依赖者若是平台包或非插件的共享包，记为阻断。
 * - 可选依赖：依赖者不删，只裁掉那一条依赖，并要求它降级后仍能构建。
 * - 豁免包（跨包验收）：只裁依赖，不删、不阻断。
 */
export function removalPlan(workspace, targets, options = {}) {
  const policy = {
    closure: options.closure === true,
    platform: new Set(options.platform ?? PLATFORM_PACKAGES),
    exempt: new Set(options.exempt ?? EXEMPT_PACKAGES),
  };
  const byName = new Map(workspace.map((pkg) => [pkg.name, pkg]));
  const errors = validateTargets(byName, targets);
  const removed = new Set(errors.length === 0 ? targets : []);
  const edges = { degraded: [], dangling: [], blocker: [], exempt: [] };
  const queue = [...removed];
  while (queue.length > 0) {
    const target = queue.shift();
    for (const pkg of workspace) {
      const kind = pkg.dependencies[target];
      if (kind === undefined || removed.has(pkg.name)) {
        continue;
      }
      const verdict = classifyDependent(pkg, kind, policy);
      if (verdict === 'removed') {
        removed.add(pkg.name);
        queue.push(pkg.name);
      } else {
        edges[verdict].push({ from: pkg.name, to: target, kind });
      }
    }
  }
  const alive = (edge) => !removed.has(edge.from);
  return {
    targets: [...targets],
    removed: workspace.filter((pkg) => removed.has(pkg.name)).map((pkg) => pkg.name),
    removedDirs: workspace.filter((pkg) => removed.has(pkg.name)).map((pkg) => pkg.dir),
    degraded: edges.degraded.filter(alive),
    dangling: edges.dangling.filter(alive),
    blockers: edges.blocker.filter(alive),
    exempt: edges.exempt.filter(alive),
    errors,
  };
}

/** 发行清单裁剪：从所有 profile 删掉被删包；`empty` 时清空所有 profile。 */
export function pruneBundles(text, removed, options = {}) {
  const json = JSON.parse(text);
  const drop = new Set(removed);
  for (const profile of Object.values(json.profiles ?? {})) {
    profile.plugins = options.empty
      ? []
      : (profile.plugins ?? []).filter((entry) => !drop.has(entry.package));
  }
  return `${JSON.stringify(json, undefined, 2)}\n`;
}

/** 裁掉一份 `package.json` 里所有指向被删包的依赖条目；没变时返回 `undefined`。 */
export function prunePackageJson(text, removed) {
  const json = JSON.parse(text);
  const drop = new Set(removed);
  let changed = false;
  for (const field of Object.keys(DEPENDENCY_FIELDS)) {
    for (const name of Object.keys(json[field] ?? {})) {
      if (drop.has(name)) {
        delete json[field][name];
        changed = true;
      }
    }
  }
  return changed ? `${JSON.stringify(json, undefined, 2)}\n` : undefined;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 一个别名条目是否指向被删包：键是包名（或其子路径），或键像模块说明符而值引用了被删包的
 * 目录（`'@test-x/y': path.resolve(__dirname, '../<被删目录>/src/y.ts')` 这类改名别名）。
 * 值是对象的条目（`paths`、`alias` 本身）从不整段删除；`include` 这类非说明符键也不按值删。
 */
function aliasMatcher(removed, removedDirs) {
  const names = [...new Set(removed)];
  const dirPatterns = removedDirs.map(
    (dir) => new RegExp(`(^|[/'"])${escapeRegExp(path.posix.basename(dir))}([/'"]|$)`),
  );
  return (key, value) => {
    if (value.trimStart().startsWith('{')) {
      return false;
    }
    if (names.some((name) => key === name || key.startsWith(`${name}/`))) {
      return true;
    }
    const specifierKey = key.startsWith('@') || key.includes('/');
    return specifierKey && dirPatterns.some((pattern) => pattern.test(value));
  };
}

const OPENERS = { '(': ')', '[': ']', '{': '}' };
const CLOSERS = new Set([')', ']', '}']);

/** 从 `start` 起扫一个属性值，返回它结束的位置（停在顶层的 `,` 或外层闭括号上）。 */
function valueEnd(text, start) {
  let depth = 0;
  let quote;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (quote !== undefined) {
      if (char === '\\') {
        index += 1;
      } else if (char === quote) {
        quote = undefined;
      }
    } else if (char === "'" || char === '"' || char === '`') {
      quote = char;
    } else if (OPENERS[char] !== undefined) {
      depth += 1;
    } else if (CLOSERS.has(char)) {
      if (depth === 0) {
        return index;
      }
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      return index;
    }
  }
  return text.length;
}

/**
 * 一个条目要删掉的区间。条目后面跟着逗号时，连逗号与行尾一起删；它是对象里最后一个条目时，
 * 改为删掉它**前面**那个逗号，免得留下 JSON 不认的尾逗号。
 */
function entrySpan(text, lineStart, end) {
  if (text[end] === ',') {
    const rest = /^[ \t]*\r?\n/.exec(text.slice(end + 1));
    return [lineStart, end + 1 + (rest?.[0].length ?? 0)];
  }
  const valueStop = lineStart + text.slice(lineStart, end).trimEnd().length;
  const before = /,\s*$/.exec(text.slice(0, lineStart));
  return [before === null ? lineStart : before.index, valueStop];
}

/**
 * 别名裁剪：TS/JS 配置（vitest alias、vite alias）与 JSONC（tsconfig paths）共用一种扫描——
 * 一行以带引号的键开头、后跟冒号即是一个属性条目，值扫到顶层逗号为止（可跨多行）。
 * 返回裁剪后的文本与被删的键。
 */
export function pruneAliasSource(text, removed, removedDirs) {
  const matches = aliasMatcher(removed, removedDirs);
  const entry = /^([ \t]*)(['"])([^'"\n]+)\2[ \t]*:[ \t]*/gm;
  const spans = [];
  const keys = [];
  for (let found = entry.exec(text); found !== null; found = entry.exec(text)) {
    const valueStart = found.index + found[0].length;
    const end = valueEnd(text, valueStart);
    if (matches(found[3], text.slice(valueStart, end))) {
      spans.push(entrySpan(text, found.index, end));
      keys.push(found[3]);
      entry.lastIndex = end;
    }
  }
  let output = text;
  for (const [start, stop] of spans.reverse()) {
    output = output.slice(0, start) + output.slice(stop);
  }
  return { text: output, keys };
}

/** 一个包目录下哪些文件可能写着别名。 */
export function isAliasFile(fileName) {
  return /^tsconfig[\w.-]*\.json$|^vite(st)?[\w.-]*\.(ts|mts|js|mjs|cts|cjs)$/.test(fileName);
}

/**
 * 像错误的行，按可定位程度排优先级：编译错误 > 失败用例的标题 > 抛出的错误 > 其余泛化信号。
 * 只取第一个命中的类别里最早的一行——`(1 test | 1 failed)` 这种摘要行不该盖过用例标题。
 */
const FAILURE_LINES = [
  /error TS\d+/,
  /^\s*FAIL\s/,
  /^\s*(\w*Error|AssertionError):|Cannot find module|Could not resolve/,
  /ERR_PNPM_\w+|^\s*×\s|\bfailed\b/i,
];

/** pnpm 递归运行时的失败包：`ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @scope/name@0.0.1 build: ...`。 */
const PNPM_FAILED_PACKAGE = /ERR_PNPM_\w+\s+(\S+?)@[\d.]+\s+(\w[\w:-]*?):?\s/;

/** 从一步的输出里定位第一处失败：失败的包（若 pnpm 报了）与第一行像错误的输出。 */
export function locateFailure(output) {
  const lines = output.split('\n');
  const failedPackage = PNPM_FAILED_PACKAGE.exec(output);
  const first = FAILURE_LINES.map((pattern) => lines.find((line) => pattern.test(line))).find(
    (line) => line !== undefined,
  );
  return {
    package: failedPackage?.[1],
    script: failedPackage?.[2],
    line: first?.trim(),
    tail: lines.slice(-40).join('\n'),
  };
}

/**
 * 暂存目录里还残留的被删包：作为条目被暂存，或进了某个条目的依赖闭包。
 * 只看这两处结构化字段——留下来的插件在自己 manifest 里**声明**对被删包的可选依赖是合法的，
 * 不算残留（按文本搜包名会把它误判成泄漏）。
 */
export function stagedCatalogLeaks(catalog, forbidden) {
  const drop = new Set(forbidden);
  const leaks = new Set();
  for (const entry of catalog.entries ?? []) {
    for (const id of [entry.manifest?.id, ...(entry.dependencyClosure ?? [])]) {
      if (drop.has(id)) {
        leaks.add(id);
      }
    }
  }
  return [...leaks].sort();
}
