/**
 * 根 `package.json` 只改了 `scripts` 时，不必跑全仓。
 *
 * 根清单变化原本一律跑所有工作区（`requiresEveryWorkspace`）：依赖、`pnpm` 字段、
 * `packageManager` 这些都能改变每个包装出来的依赖树，局部推断不了。但 `scripts` 只是
 * 仓库级命令的别名，几乎全部指向 `tools/` 下的脚本——#347 只给 tools 加了一条脚本，
 * 也落进了 45 个包的整仓覆盖率。
 *
 * 判据（用户 2026-10-29 裁决，见 `openspec/changes/topos-incremental-build`）：
 *
 *  - 每一个待推更新的「基线 → 本地」两份根清单都解析得了，且**去掉 `scripts` 之后完全相等**，
 *    才把 `package.json` 换成 {@link ROOT_SCRIPTS_SCOPE}，交给 `@topos/tools` 的用例；
 *  - 任何一份读不到、JSON 坏了、基线找不到，一律保守地保留 `package.json`，照旧全仓。
 */
import { isDeepStrictEqual } from 'node:util';

import { baseForUpdate, git } from './affected-push-git.mjs';

export const ROOT_MANIFEST = 'package.json';

/** 根清单只差 `scripts` 时换成的虚拟路径；`affected-test-scope.mjs` 把它映射到 tools 用例。 */
export const ROOT_SCRIPTS_SCOPE = 'package.json#scripts';

function withoutScripts(text) {
  const manifest = JSON.parse(text);
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new TypeError('根清单不是对象');
  }
  const { scripts, ...rest } = manifest;
  void scripts;
  return rest;
}

/** 两份根清单是否只差 `scripts`。解析不了即为否——宁可全仓，不可漏测。 */
export function onlyRootScriptsChanged(before, after) {
  if (typeof before !== 'string' || typeof after !== 'string') {
    return false;
  }
  try {
    return isDeepStrictEqual(withoutScripts(before), withoutScripts(after));
  } catch {
    return false;
  }
}

/** 纯函数：给出每个更新的前后两份文本，决定 `package.json` 要不要降级。 */
export function scopeRootManifest(files, pairs) {
  if (!files.includes(ROOT_MANIFEST)) {
    return files;
  }
  if (
    pairs.length === 0 ||
    !pairs.every(({ before, after }) => onlyRootScriptsChanged(before, after))
  ) {
    return files;
  }
  return [...files.filter((file) => file !== ROOT_MANIFEST), ROOT_SCRIPTS_SCOPE].sort();
}

/** 推送接线：从 git 取每个更新的基线与本地版本。基线找不到即视为解析失败。 */
export function scopeRootManifestForPush(files, updates, repoRoot, remoteName) {
  if (!files.includes(ROOT_MANIFEST)) {
    return files;
  }
  const pairs = [];
  for (const update of updates) {
    const base = baseForUpdate(repoRoot, remoteName, update);
    if (!base) {
      return files;
    }
    pairs.push({
      before: git(repoRoot, ['show', `${base}:${ROOT_MANIFEST}`], true),
      after: git(repoRoot, ['show', `${update.localSha}:${ROOT_MANIFEST}`], true),
    });
  }
  return scopeRootManifest(files, pairs);
}
