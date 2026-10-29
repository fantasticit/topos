import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';

import { baseForUpdate, git, withoutGitRepositoryEnvironment } from './affected-push-git.mjs';

const ROOT_MANIFEST = 'package.json';
// 批量运行工具，或任意位置上形如 `/…/` 的参数（pnpm 的正则选脚本，不管 run 前后夹了什么参数、
// 是否省略 run）。绝对路径也会命中，只会让范围变宽
const PATTERN_RUN = /\b(?:npm-run-all2?|run-s|run-p|concurrently)\b|(?:^|\s)["']?\/[^\s"']*\//u;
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
 * 根清单只改了 `scripts` 时返回新增、删除或改写的脚本名（可为空数组），
 * 连同前后两版里直接或间接调用它们的根脚本（`a: 'pnpm run b'` 改了 b 也算 a）；
 * 依赖、`pnpm` 设置等其它字段有变化、根脚本按正则或通配批量调用脚本、或无法解析时返回 null，保留全仓回归。
 * 按字面量包含匹配，`test` 会带出 `test:coverage`，范围只会偏宽。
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
  // 按正则或通配批量调用脚本（`pnpm run "/^lint:.*/"`、npm-run-all 的 `lint:*`）时
  // 调用关系无法按字面量还原，宁可全仓回归
  const commands = [...Object.values(beforeScripts), ...Object.values(afterScripts)];
  if (commands.some((command) => typeof command === 'string' && PATTERN_RUN.test(command))) {
    return null;
  }
  const changed = new Set(
    [...all].filter((name) => !isDeepStrictEqual(beforeScripts[name], afterScripts[name])),
  );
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
 * 根清单只改了 `scripts` 时，把它换成引用这些脚本名的工作区清单，交给现有的直接改动规则；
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
