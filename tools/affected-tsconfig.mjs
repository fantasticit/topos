import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';

import { baseForUpdate, git } from './affected-push-git.mjs';

/** 宽松解析（容许注释与尾逗号）；失败返回 null，由调用方按生产改动处理。 */
function parseTsconfig(text) {
  const { config, error } = ts.parseConfigFileTextToJson('tsconfig.json', text);
  return error || config === null || typeof config !== 'object' ? null : config;
}

/**
 * `tsconfig.build.json` 是否自己声明了 `compilerOptions.paths`（覆盖开发期别名）。
 * 没覆盖的包，构建会读到 `tsconfig.json` 里的 paths，那里的改动可能影响产物。
 */
export function buildOverridesPaths(buildConfigText) {
  const config = buildConfigText === null ? null : parseTsconfig(buildConfigText);
  const paths = config?.compilerOptions?.paths;
  return typeof paths === 'object' && paths !== null;
}

function withoutPaths(config) {
  const copy = structuredClone(config);
  if (copy.compilerOptions && typeof copy.compilerOptions === 'object') {
    delete copy.compilerOptions.paths;
  }
  return copy;
}

/** 两版 tsconfig 的差异是否只落在 `compilerOptions.paths`。任一版缺失或解析失败都算否。 */
export function onlyPathsChanged(before, after) {
  if (before === null || after === null) {
    return false;
  }
  const left = parseTsconfig(before);
  const right = parseTsconfig(after);
  return (
    left !== null && right !== null && isDeepStrictEqual(withoutPaths(left), withoutPaths(right))
  );
}

/**
 * 给「有 tsconfig.build.json、且本次推送里 tsconfig.json 仅改了 paths」的工作区打上
 * `tsconfigPathsOnly`。`tsconfig.build.json` 继承 `tsconfig.json`，target / module / strict 等
 * 一改就会改 dist，所以只有 paths 的变化（影响解析而不影响产出）才算开发期配置。
 */
export function withTsconfigPathsOnly(files, workspaces, updates, repoRoot, remoteName) {
  const changed = new Set(files);
  return workspaces.map((workspace) => {
    const file = `${workspace.directory}/tsconfig.json`;
    if (!workspace.buildOverridesPaths || !changed.has(file)) {
      return workspace;
    }
    const pathsOnly =
      updates.length > 0 &&
      updates.every((update) => {
        const base = baseForUpdate(repoRoot, remoteName, update);
        return (
          base !== null &&
          base !== undefined &&
          onlyPathsChanged(
            git(repoRoot, ['show', `${base}:${file}`], true),
            git(repoRoot, ['show', `${update.localSha}:${file}`], true),
          )
        );
      });
    return { ...workspace, tsconfigPathsOnly: pathsOnly };
  });
}

/** 读盘版：包目录里没有 `tsconfig.build.json` 就是没覆盖。 */
export function buildOverridesPathsIn(directory) {
  const file = path.join(directory, 'tsconfig.build.json');
  return buildOverridesPaths(existsSync(file) ? readFileSync(file, 'utf8') : null);
}
