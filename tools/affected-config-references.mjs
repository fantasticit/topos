import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const CONFIG_FILE = /^(?:vitest|vite|tsconfig|eslint)[\w.-]*\.(?:[cm]?[jt]s|json)$/u;
const MODULE_SPECIFIER =
  /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/gu;

function resolveExisting(target) {
  const candidates = [
    target,
    target.replace(/\.js$/u, '.ts'),
    target.replace(/\.mjs$/u, '.mts'),
    `${target}.ts`,
    `${target}.json`,
  ];
  return candidates.find((candidate) => existsSync(candidate));
}

function specifiersOf(file, text) {
  if (file.endsWith('.json')) {
    const { config } = ts.parseConfigFileTextToJson(file, text);
    const extended = config?.extends;
    return (Array.isArray(extended) ? extended : [extended]).filter(
      (value) => typeof value === 'string' && value.startsWith('.'),
    );
  }
  return [...text.matchAll(MODULE_SPECIFIER)].map((match) => match[1]);
}

/**
 * 一个包的配置文件（vitest / vite / tsconfig / eslint）引用了**别的包**里的哪些配置文件，
 * 以仓库相对路径返回（只认 `packages/` 下的包配置，`tools/` 下的构建助手不算）。被引用方一改，引用方的用例或类型检查就换了底，必须跟着进计划。
 */
export function configDependenciesOf(repoRoot, directory) {
  const absolute = path.join(repoRoot, directory);
  const found = new Set();
  for (const name of readdirSync(absolute).filter((entry) => CONFIG_FILE.test(entry))) {
    const text = readFileSync(path.join(absolute, name), 'utf8');
    for (const specifier of specifiersOf(name, text)) {
      const resolved = resolveExisting(path.resolve(absolute, specifier));
      const relative = resolved && path.relative(repoRoot, resolved).replaceAll('\\', '/');
      if (
        relative &&
        relative.startsWith('packages/') &&
        !relative.startsWith(`${directory}/`) &&
        CONFIG_FILE.test(path.basename(relative))
      ) {
        found.add(relative);
      }
    }
  }
  return [...found].sort();
}

/**
 * 本次改到的配置文件被哪些包的配置引用着：这些包要跟着进计划。
 * 引用是传递的：A 引用 B 的配置、B 引用 C 的配置，C 一改，B 的有效配置变了，A 也得进。
 * 以「已入选集合」做不动点迭代，天然防环。
 */
export function workspacesReferencing(paths, workspaces) {
  const selected = new Set(
    workspaces
      .filter(({ configDependencies = [] }) =>
        paths.some((file) => configDependencies.includes(file)),
      )
      .map(({ name }) => name),
  );
  let grew = true;
  while (grew) {
    grew = false;
    const owners = workspaces.filter(({ name }) => selected.has(name));
    for (const workspace of workspaces) {
      const reachesSelected = (workspace.configDependencies ?? []).some((file) =>
        owners.some(({ directory }) => file.startsWith(`${directory}/`)),
      );
      if (!selected.has(workspace.name) && reachesSelected) {
        selected.add(workspace.name);
        grew = true;
      }
    }
  }
  return [...selected];
}
