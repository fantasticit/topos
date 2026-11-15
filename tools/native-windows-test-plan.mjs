import { existsSync } from 'node:fs';
import path from 'node:path';
import { withBrowserTestPlans } from './browser-test-plan.mjs';

import {
  assetAuditTestsOf,
  isDevelopmentConfigFile,
  isDocumentationFile,
  isTestFile,
  normalized,
  ownerOf,
  pluginBoundaryAuditTestsOf,
  repositoryTargetedTestsForFile,
  SOURCE_AUDIT_TESTS,
  targetedTestsForFile,
} from './affected-test-scope.mjs';

const sorted = (values) => [...values].sort((left, right) => left.localeCompare(right));
function addTests(selected, name, tests) {
  if (tests.length === 0) {
    return;
  }
  const current = selected.get(name) ?? new Set();
  for (const test of tests) {
    current.add(test);
  }
  selected.set(name, current);
}

function changedRunnableTests(files, workspaces, selected) {
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    if (!owner || !isTestFile(file, owner) || !/\.(?:test|spec)\.tsx?$/u.test(file)) {
      continue;
    }
    const relative = file.slice(owner.directory.length + 1);
    if (!owner.absoluteDirectory || existsSync(path.join(owner.absoluteDirectory, relative))) {
      addTests(selected, owner.name, [relative]);
    }
  }
}

function configuredTests(files, workspaces, selected) {
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    const name = owner?.name ?? '@topos/tools';
    const tests = owner ? targetedTestsForFile(file, owner) : repositoryTargetedTestsForFile(file);
    addTests(selected, name, tests);
  }
}

function changedSourceNames(files, workspaces) {
  const names = new Set();
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    if (!owner) {
      continue;
    }
    const relative = file.slice(owner.directory.length + 1);
    if (
      (relative.startsWith('src/') || relative === 'vite-plugin-host.ts') &&
      /\.tsx?$/u.test(file)
    ) {
      names.add(owner.name);
    }
  }
  return names;
}

function auditTests(files, workspaces, selected) {
  const changed = changedSourceNames(files, workspaces);
  for (const workspace of workspaces) {
    if (workspace.sourceAuditDependencies?.some((name) => changed.has(name))) {
      addTests(selected, workspace.name, SOURCE_AUDIT_TESTS.get(workspace.name) ?? []);
    }
  }
  for (const [name, tests] of assetAuditTestsOf(files)) {
    addTests(selected, name, tests);
  }
  for (const [name, tests] of pluginBoundaryAuditTestsOf(files, workspaces)) {
    addTests(selected, name, tests);
  }
}

function exactTestPlans(files, workspaces) {
  const selected = new Map();
  changedRunnableTests(files, workspaces, selected);
  configuredTests(files, workspaces, selected);
  auditTests(files, workspaces, selected);
  return sorted(selected.keys()).map((name) => ({
    script: 'test:files',
    packages: [name],
    tests: sorted(selected.get(name)),
  }));
}

export function usesTypecheckWithoutBehaviorTest(file, workspace) {
  const relative = file.slice(workspace.directory.length + 1);
  if (!workspace.scripts.includes('test')) {
    return workspace.scripts.includes('typecheck');
  }
  if (workspace.name === '@topos/ui') {
    return relative.startsWith('src/');
  }
  if (workspace.name === '@topos/app') {
    return (
      /\.css$/u.test(relative) ||
      /^src\/(?:app\/(?:shell|onboarding)\/|shared\/(?:ui|theme)\/|features\/[^/]+\/ui\/)/u.test(
        relative,
      )
    );
  }
  return workspace.isPlugin && /^src\/surface(?:[-/]|\.tsx?$)/u.test(relative);
}

function directlyChangedProductionNames(files, workspaces, coveredFiles) {
  const names = new Set();
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    if (
      owner &&
      !coveredFiles.has(file) &&
      !isDocumentationFile(file, owner) &&
      !isTestFile(file, owner) &&
      !isDevelopmentConfigFile(file, owner) &&
      !usesTypecheckWithoutBehaviorTest(file, owner)
    ) {
      names.add(owner.name);
    }
  }
  return sorted(names);
}

/**
 * Windows 原生环境不伪装成 POSIX：全包类型检查守住依赖图，本次行为用例守住改动路径。
 * 没有同行为用例的产线包直接阻断，避免把“不跑 Linux 套件”退化成无条件放行。
 */
export function nativeWindowsTestPlansForChanges(
  files,
  names,
  workspaces,
  _portableManifestOnly,
  { vitest = [], coveredFiles = [] } = {},
) {
  const exact = exactTestPlans(files, workspaces);
  const desktop = files.map(normalized).some((file) => {
    const owner = ownerOf(file, workspaces);
    return owner?.name === 'topos-desktop' && !isDocumentationFile(file, owner);
  });
  const testsByPackage = new Map();
  for (const {
    packages: [name],
    tests,
  } of [...exact, ...vitest]) {
    addTests(testsByPackage, name, tests);
  }
  const tested = new Set(exact.flatMap((plan) => plan.packages));
  if (desktop) {
    tested.add('topos-desktop');
  }
  const untested = directlyChangedProductionNames(files, workspaces, new Set(coveredFiles)).filter(
    (name) => !tested.has(name),
  );
  if (untested.length > 0) {
    throw new Error(
      `Windows 原生门禁发现没有同行为用例的产线包：${untested.join('、')}。` +
        '请修改或新增相关测试，或在 TARGETED_TESTS_BY_FILE 中登记真实调用者。',
    );
  }
  const selected = new Set(names);
  const affected = workspaces.filter(({ name }) => selected.has(name));
  const typecheck = affected
    .filter(({ scripts }) => scripts.includes('typecheck'))
    .map(({ name }) => name);
  const fallback = affected
    .filter(
      ({ name, scripts }) =>
        name !== 'topos-desktop' && !scripts.includes('typecheck') && scripts.includes('test'),
    )
    .map(({ name }) => name);
  const fallbackSet = new Set(fallback);
  return withBrowserTestPlans(
    [
      ...(typecheck.length > 0 ? [{ script: 'typecheck', packages: sorted(typecheck) }] : []),
      ...(fallback.length > 0 ? [{ script: 'test', packages: sorted(fallback) }] : []),
      ...(desktop ? [{ script: 'test:desktop', packages: ['topos-desktop'] }] : []),
      ...sorted(testsByPackage.keys())
        .filter((name) => !fallbackSet.has(name) && !(desktop && name === 'topos-desktop'))
        .map((name) => ({
          script: 'test:files',
          packages: [name],
          tests: sorted(testsByPackage.get(name)),
        })),
    ],
    workspaces,
  );
}
