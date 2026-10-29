import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

import { baseForUpdate, git, withoutGitRepositoryEnvironment } from './affected-push-git.mjs';

const ROOT_MANIFEST = 'package.json';
// 批量运行工具，或任意位置上形如 `/…/` 的参数（pnpm 的正则选脚本，不管 run 前后夹了什么参数、
// 是否省略 run）。绝对路径也会命中，只会让范围变宽
const PATTERN_RUN = /\b(?:npm-run-all2?|run-s|run-p|concurrently)\b|(?:^|\s)["']?\/[^\s"']*\//u;
// 允许缩小范围的新增脚本名：带命名空间冒号（`verify:affected`），且不以 pre / post / pnpm: 开头。
// npm 与 pnpm 隐式调用的脚本名（install、prepare、pre<X>、post<X>、pnpm:devPreinstall 等）都不满足，
// 用允许名单而非拒绝名单，包管理器新增的隐式钩子也不会被放过
const NARROWABLE_NAME = /^(?!pre|post|pnpm:)[a-z0-9][\w.-]*:[\w.:-]+$/u;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readManifest(text) {
  try {
    const manifest = JSON.parse(text);
    return isRecord(manifest) && (manifest.scripts === undefined || isRecord(manifest.scripts))
      ? manifest
      : null;
  } catch {
    return null;
  }
}

/**
 * 根清单只**新增**了脚本时返回新增的脚本名，连同前后两版里直接或间接按字面量调用它们的根脚本
 * （`a: 'pnpm run x:b'` 新增了 x:b 也算 a）。只有这种情况能按名字找全受影响方：新增脚本改变不了
 * 已有命令的行为，除非被已有命令按名字调用（闭包找出来），或被隐式调用（下列情况）。
 * 下列情况都返回 null，保留全仓回归：已有脚本被改写或删除（会改变已有命令，调用方式无法穷举）；
 * 新增名不是带命名空间冒号的普通名（可能被包管理器隐式调用，如 `prepare`、`pnpm:devPreinstall`）；根脚本按正则或
 * 通配批量调用脚本；依赖、`pnpm` 设置等其它字段有变化；无法解析。
 * 按字面量包含匹配，新增 `test:unit` 会带出已有的 `test:unit:watch`，范围只会偏宽。
 */
export function rootScriptChanges(beforeText, afterText) {
  const before = readManifest(beforeText);
  const after = readManifest(afterText);
  if (!before || !after) {
    return null;
  }
  const { scripts: beforeScripts = {}, ...beforeRest } = before;
  const { scripts: afterScripts = {}, ...afterRest } = after;
  if (!isDeepStrictEqual(beforeRest, afterRest)) {
    return null;
  }
  const all = new Set([...Object.keys(beforeScripts), ...Object.keys(afterScripts)]);
  const changed = new Set(
    [...all].filter((name) => !isDeepStrictEqual(beforeScripts[name], afterScripts[name])),
  );
  const commands = [...Object.values(beforeScripts), ...Object.values(afterScripts)];
  if (
    [...changed].some(
      (name) => Object.hasOwn(beforeScripts, name) || !NARROWABLE_NAME.test(name),
    ) ||
    commands.some((command) => typeof command === 'string' && PATTERN_RUN.test(command))
  ) {
    return null;
  }
  // 按字面量向上闭包：调用了已选脚本名的根脚本也要回归引用它的工作区
  const commandsOf = (name) =>
    [beforeScripts[name], afterScripts[name]]
      .filter((command) => typeof command === 'string')
      .join('\n');
  for (let grew = true; grew;) {
    grew = false;
    for (const name of all) {
      if (!changed.has(name) && [...changed].some((target) => commandsOf(name).includes(target))) {
        changed.add(name);
        grew = true;
      }
    }
  }
  return [...changed].sort();
}

/** 路径所属的工作区目录：嵌套工作区（`tools/eslint-plugin-topos`）取最长前缀。 */
function ownerDirectory(file, directories) {
  let owner = null;
  for (const directory of directories) {
    if (file.startsWith(`${directory}/`) && (owner === null || directory.length > owner.length)) {
      owner = directory;
    }
  }
  return owner;
}

/**
 * 在提交 `sha` 的工作区目录里按字面量查找脚本名，返回引用它们的工作区清单路径；
 * 查找出错时返回 null。名字越常见（如 `build`、`test`）命中的包越多，宁多勿漏。
 */
export function workspacesReferencingScripts(repoRoot, sha, names, workspaces) {
  const directories = workspaces.map(({ directory }) => directory).filter(Boolean);
  const files = new Set();
  for (const name of names) {
    const result = spawnSync(
      'git',
      ['grep', '-l', '-z', '-F', '-e', name, sha, '--', ...directories],
      { cwd: repoRoot, encoding: 'utf8', env: withoutGitRepositoryEnvironment(process.env) },
    );
    if (result.status === 1) {
      continue;
    }
    if (result.status !== 0) {
      return null;
    }
    for (const entry of result.stdout.split('\0').filter(Boolean)) {
      const owner = ownerDirectory(entry.slice(sha.length + 1), directories);
      if (owner !== null) {
        files.add(`${owner}/package.json`);
      }
    }
  }
  return [...files].sort();
}

/**
 * 根清单只新增了可缩小的脚本时（见 rootScriptChanges），把它换成引用这些脚本名的工作区清单，交给现有的直接改动规则；
 * 其它情况原样返回，由 `requiresEveryWorkspace` 跑全仓。
 */
export function scopeRootManifestForPush(files, updates, repoRoot, remoteName, workspaces) {
  if (!files.includes(ROOT_MANIFEST)) {
    return files;
  }
  const scoped = new Set(files.filter((file) => file !== ROOT_MANIFEST));
  for (const update of updates) {
    const base = baseForUpdate(repoRoot, remoteName, update);
    if (!base) {
      return files;
    }
    const before = git(repoRoot, ['show', `${base}:${ROOT_MANIFEST}`], true);
    const after = git(repoRoot, ['show', `${update.localSha}:${ROOT_MANIFEST}`], true);
    const names = before === null || after === null ? null : rootScriptChanges(before, after);
    if (names === null) {
      return files;
    }
    const referencing = workspacesReferencingScripts(repoRoot, update.localSha, names, workspaces);
    if (referencing === null) {
      return files;
    }
    for (const file of referencing) {
      scoped.add(file);
    }
  }
  return [...scoped].sort();
}
