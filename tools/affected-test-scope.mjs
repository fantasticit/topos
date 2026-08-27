import { existsSync } from 'node:fs';
import path from 'node:path';

const REQUIRE_EXPLICIT_LONG_COVERAGE = new Set(['@topos/app']);
const AUTO_TARGET_TEST_PACKAGES = new Set(['@topos/app']);
const INTENTIONAL_FULL_COVERAGE_FILES = new Set(['packages/topos-app/vitest.config.ts']);
const TARGETED_TESTS_BY_FILE = new Map([
  ['tools/affected-push-git.mjs', ['affected-tests.test.ts']],
  ['tools/affected-test-scope.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.d.mts', ['affected-tests.test.ts']],
  ['tools/affected-tests.mjs', ['affected-tests.test.ts']],
  ['tools/affected-tests.test.ts', ['affected-tests.test.ts']],
  ['packages/topos-app/src/KernelPluginRemove.tsx', ['test/kernel-plugin-revoke.test.tsx']],
  [
    'packages/topos-app/src/RemoveControl.tsx',
    [
      'test/asset-remove.test.tsx',
      'test/kernel-plugin-revoke.test.tsx',
      'test/summon-catalog-pane.test.tsx',
    ],
  ],
  ['packages/topos-app/src/kernel-plugin-pane.module.css', ['test/kernel-plugin-revoke.test.tsx']],
  [
    'packages/topos-app/src/remove-control.module.css',
    [
      'test/asset-remove.test.tsx',
      'test/kernel-plugin-revoke.test.tsx',
      'test/summon-catalog-pane.test.tsx',
    ],
  ],
]);

export const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');

export function ownerOf(file, workspaces) {
  const target = normalized(file);
  return [...workspaces]
    .sort((left, right) => right.directory.length - left.directory.length)
    .find(({ directory }) => target === directory || target.startsWith(`${directory}/`));
}

export function isTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return relative.startsWith('test/') || /\.(?:test|spec)\.tsx?$/u.test(relative);
}

function isRunnableTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return /\.(?:test|spec)\.tsx?$/u.test(relative);
}

export function targetedTestsForFile(file, workspace) {
  const target = normalized(file);
  const configured = TARGETED_TESTS_BY_FILE.get(target);
  if (workspace.absoluteDirectory && isTestFile(target, workspace)) {
    const relative = target.slice(workspace.directory.length + 1);
    if (!existsSync(path.join(workspace.absoluteDirectory, relative))) {
      return [];
    }
  }
  if (configured) {
    return configured;
  }
  if (AUTO_TARGET_TEST_PACKAGES.has(workspace.name) && isRunnableTestFile(target, workspace)) {
    return [target.slice(workspace.directory.length + 1)];
  }
  return [];
}

function isDocumentationFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return relative === 'README.md';
}

function isWorkspaceManifest(file, workspace) {
  return normalized(file) === `${workspace.directory}/package.json`;
}

function unclassifiedFilesOf(files, workspace, workspaces) {
  return files.filter((file) => {
    const owner = ownerOf(file, workspaces);
    return (
      owner?.name === workspace.name &&
      !isDocumentationFile(file, workspace) &&
      !isWorkspaceManifest(file, workspace) &&
      !isTestFile(file, workspace) &&
      !INTENTIONAL_FULL_COVERAGE_FILES.has(file) &&
      targetedTestsForFile(file, workspace).length === 0
    );
  });
}

/** 长耗时覆盖率必须由依赖扩散或显式分类触发，禁止文件漏登记后静默回退。 */
export function longCoverageScopeProblem(files, workspaces, fullTestWorkspaceNames) {
  const paths = files.map(normalized);
  const fullAffected = new Set(fullTestWorkspaceNames(paths, workspaces));
  const problems = [];
  for (const workspace of workspaces) {
    if (!REQUIRE_EXPLICIT_LONG_COVERAGE.has(workspace.name) || !fullAffected.has(workspace.name)) {
      continue;
    }
    const unclassified = unclassifiedFilesOf(paths, workspace, workspaces);
    if (unclassified.length === 0) {
      continue;
    }
    const unclassifiedSet = new Set(unclassified);
    const remaining = paths.filter((file) => !unclassifiedSet.has(file));
    if (fullTestWorkspaceNames(remaining, workspaces).includes(workspace.name)) {
      continue;
    }
    problems.push(...unclassified);
  }
  if (problems.length === 0) {
    return null;
  }
  const fileList = [...new Set(problems)]
    .sort((left, right) => left.localeCompare(right))
    .map((file) => `- ${file}`)
    .join('\n');
  return [
    '以下文件尚未声明精确测试范围，继续会触发界面整包覆盖率，已在执行前停止：',
    fileList,
    '请在 TARGETED_TESTS_BY_FILE 中登记相关用例；确实需要完整回归时，才加入 INTENTIONAL_FULL_COVERAGE_FILES。',
  ].join('\n');
}
