#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { pnpmBatchesForPlan, runTestBatches } from './push-test-batches.mjs';
export { pnpmArgsForPlan, pnpmBatchesForPlan } from './push-test-batches.mjs';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  assetAuditTestsOf,
  duplicatedCoverageFiles,
  duplicatedTargetKeys,
  isDevelopmentConfigFile,
  isDocumentationFile,
  isRuntimeAssetFile,
  isSourceAuditFile,
  isTestFile,
  longCoverageScopeProblem as findLongCoverageScopeProblem,
  normalized,
  ownerOf,
  pluginBoundaryAuditTestsOf,
  isPlatformDirectory,
  repositoryTargetedTestsForFile,
  requiresEveryWorkspace,
  SOURCE_AUDIT_TESTS,
  sourceAuditDependencies,
  targetedTestsForFile,
} from './affected-test-scope.mjs';
import {
  baseForUpdate,
  changedFilesForPush,
  git,
  parsePushUpdates,
  pushContextProblem,
  scrubGitRepositoryEnvironment,
  validatePushContext,
  withoutGitRepositoryEnvironment,
} from './affected-push-git.mjs';
import { nativeWindowsTestPlansForChanges } from './native-windows-test-plan.mjs';
import { isSharedUiSource, sharedUiTestsOf } from './shared-ui-test-targets.mjs';
import { withBrowserTestPlans } from './browser-test-plan.mjs';
import {
  coreTestPlansForChanges as buildCorePlans,
  withLegacyBrowserPlans,
} from './core-test-plan.mjs';
import { scopeFilesForPush } from './affected-lockfile.mjs';
import { scopeRootManifestForPush } from './affected-root-manifest.mjs';
import { configDependenciesOf, workspacesReferencing } from './affected-config-references.mjs';
import { buildOverridesPathsIn, withTsconfigPathsOnly } from './affected-tsconfig.mjs';

export { onlyPathsChanged, withTsconfigPathsOnly } from './affected-tsconfig.mjs';

export { lockfileWorkspaceFiles } from './affected-lockfile.mjs';
export {
  rootScriptChanges,
  scopeRootManifestForPush,
  workspacesReferencingScripts,
} from './affected-root-manifest.mjs';

export { nativeWindowsTestPlansForChanges } from './native-windows-test-plan.mjs';

const NON_TEST_WORKSPACE_DEV_DEPENDENCIES = new Set(['eslint-plugin-topos']);
const DESKTOP_MANIFEST = 'packages/topos-desktop/package.json';
const PORTABLE_DESKTOP_FILES = new Set([
  DESKTOP_MANIFEST,
  'packages/topos-desktop/scripts/package-portable.mjs',
  'packages/topos-desktop/scripts/portable-cache.mjs',
  'packages/topos-desktop/scripts/portable-package.mjs',
  'packages/topos-desktop/test/package-portable.test.ts',
]);
const IMPLICIT_RUNTIME_DEPENDENCIES = new Map([
  // 桌面测试会把 host 打成 sidecar；这条运行时依赖目前没有写进 package.json。
  // 界面变动不应因此扩散到原生壳、sidecar 和 Rust 门禁。
  ['topos-desktop', ['@topos/host']],
]);
const sorted = (values) => [...values].sort((left, right) => left.localeCompare(right));

export {
  changedFilesForPush,
  duplicatedCoverageFiles,
  duplicatedTargetKeys,
  parsePushUpdates,
  pushContextProblem,
  scrubGitRepositoryEnvironment,
  withoutGitRepositoryEnvironment,
};

function reverseDependentsOf(seedNames, workspaces) {
  const affected = new Set(seedNames);
  let added = true;
  while (added) {
    added = false;
    for (const workspace of workspaces) {
      const dependsOnAffected = workspace.runtimeDependencies.some((name) => affected.has(name));
      if (!affected.has(workspace.name) && dependsOnAffected) {
        affected.add(workspace.name);
        added = true;
      }
    }
  }
  return affected;
}

function runtimeDependentNames(seedNames, workspaces) {
  const dependents = new Set();
  for (const seed of seedNames) {
    const affected = reverseDependentsOf([seed], workspaces);
    affected.delete(seed);
    for (const name of affected) {
      dependents.add(name);
    }
  }
  return dependents;
}

function testDependentsOf(runtimeAffected, workspaces) {
  return new Set(
    workspaces
      .filter(({ testDependencies }) => testDependencies.some((name) => runtimeAffected.has(name)))
      .map(({ name }) => name),
  );
}

function sourceAuditDependentsOf(files, workspaces) {
  const changedSources = new Set();
  for (const file of files) {
    const owner = ownerOf(file, workspaces);
    if (owner && isSourceAuditFile(file, owner)) {
      changedSources.add(owner.name);
    }
  }
  return new Set(
    workspaces
      .filter(({ sourceAuditDependencies = [] }) =>
        sourceAuditDependencies.some((name) => changedSources.has(name)),
      )
      .map(({ name }) => name),
  );
}

/** 计算需要跑整包回归的工作区；跨包源码扫描另行走定向审计。 */
function fullTestWorkspaceNames(files, workspaces) {
  const paths = files.map(normalized);
  if (requiresEveryWorkspace(paths, workspaces)) {
    return sorted(workspaces.map(({ name }) => name));
  }

  const direct = new Set();
  const production = new Set();
  const targeted = new Set();
  for (const file of paths) {
    const owner = ownerOf(file, workspaces);
    if (!owner || isDocumentationFile(file, owner) || isSharedUiSource(file)) {
      continue;
    }
    if (targetedTestsForFile(file, owner).length > 0) {
      targeted.add(owner.name);
    } else {
      direct.add(owner.name);
    }
    if (
      !isTestFile(file, owner) &&
      !isRuntimeAssetFile(file, owner) &&
      !isDevelopmentConfigFile(file, owner)
    ) {
      production.add(owner.name);
    }
  }
  workspacesReferencing(paths, workspaces).forEach((name) => direct.add(name));
  const runtimeAffected = reverseDependentsOf(production, workspaces);
  const runtimeDependents = runtimeDependentNames(production, workspaces);
  for (const name of targeted) {
    if (!direct.has(name) && !runtimeDependents.has(name)) {
      runtimeAffected.delete(name);
    }
  }
  const testAffected = testDependentsOf(runtimeAffected, workspaces);
  return sorted(new Set([...direct, ...runtimeAffected, ...testAffected]));
}

export function longCoverageScopeProblem(files, workspaces) {
  return findLongCoverageScopeProblem(files, workspaces, fullTestWorkspaceNames);
}

function targetedWorkspaceNames(files, workspaces) {
  const affected = new Set();
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    if (owner && targetedTestsForFile(file, owner).length > 0) {
      affected.add(owner.name);
    } else if (repositoryTargetedTestsForFile(file).length > 0) {
      affected.add('@topos/tools');
    }
  }
  return affected;
}

/** 根据精确文件清单计算应运行用例的工作区；产线改动会扩散到运行时反向依赖。 */
export function affectedWorkspaceNames(files, workspaces) {
  const paths = files.map(normalized);
  const fullTestAffected = fullTestWorkspaceNames(paths, workspaces);
  const targetedAffected = targetedWorkspaceNames(paths, workspaces);
  const sourceAuditAffected = sourceAuditDependentsOf(paths, workspaces);
  const assetAuditAffected = assetAuditTestsOf(paths).keys();
  const pluginBoundaryAffected = pluginBoundaryAuditTestsOf(paths, workspaces).keys();
  return sorted(
    new Set([
      ...fullTestAffected,
      ...targetedAffected,
      ...sourceAuditAffected,
      ...assetAuditAffected,
      ...pluginBoundaryAffected,
      ...sharedUiTestsOf(paths, workspaces).keys(),
    ]),
  );
}

/** 只因跨包读盘被带进来的包：源码审计与资产审计两张表合成一份定向清单。 */
function auditTestsByConsumer(files, workspaces, names, fullTestAffected) {
  const sourceAuditAffected = sourceAuditDependentsOf(files, workspaces);
  const assetTests = assetAuditTestsOf(files);
  const pluginBoundaryTests = pluginBoundaryAuditTestsOf(files, workspaces);
  const sharedUiTests = sharedUiTestsOf(files, workspaces, { validate: true });
  const merged = new Map();
  for (const name of names) {
    const tests = new Set([
      ...(sourceAuditAffected.has(name) ? (SOURCE_AUDIT_TESTS.get(name) ?? []) : []),
      ...(assetTests.get(name) ?? []),
      ...(pluginBoundaryTests.get(name) ?? []),
      ...(sharedUiTests.get(name) ?? []),
    ]);
    if (tests.size > 0 && !fullTestAffected.has(name)) {
      merged.set(name, [...tests]);
    }
  }
  return merged;
}

/**
 * 覆盖率棘轮守的是各包自己源码的覆盖率数字，改 core 不会降低 cli 的那个数字。
 * 所以只有**本次直接被改到**的包跑 `test:coverage`；只因反向依赖被带进来的包跑 `test`
 * 就够了——要证伪的是"下游行为坏了"，不是"下游覆盖率掉了"。
 */
function coverageWorkspaceNames(files, workspaces) {
  const paths = files.map(normalized);
  if (requiresEveryWorkspace(paths, workspaces)) {
    return workspaces.map(({ name }) => name);
  }
  const changed = new Set();
  for (const file of paths) {
    const owner = ownerOf(file, workspaces);
    if (owner && !isDocumentationFile(file, owner)) {
      changed.add(owner.name);
    }
  }
  return [...changed];
}

/** 把跑覆盖率棘轮的包与只跑普通测试的包分开。 */
export function testPlansFor(names, workspaces, coverageNames) {
  const selected = new Set(names);
  const ratchet = new Set(coverageNames);
  const runsCoverage = ({ name, scripts }) =>
    scripts.includes('test:coverage') && (ratchet.has(name) || !scripts.includes('test'));
  const coverage = workspaces.filter(
    (workspace) => selected.has(workspace.name) && runsCoverage(workspace),
  );
  const plain = workspaces.filter(
    (workspace) =>
      selected.has(workspace.name) &&
      !runsCoverage(workspace) &&
      workspace.scripts.includes('test'),
  );
  return [
    ...(coverage.length > 0
      ? [{ script: 'test:coverage', packages: sorted(coverage.map(({ name }) => name)) }]
      : []),
    ...(plain.length > 0
      ? [{ script: 'test', packages: sorted(plain.map(({ name }) => name)) }]
      : []),
  ];
}

function targetedTestPlansForChanges(files, workspaces, fullTestAffected) {
  const testsByWorkspace = new Map();
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    const workspaceName = owner?.name ?? '@topos/tools';
    if (fullTestAffected.has(workspaceName)) {
      continue;
    }
    const tests = owner ? targetedTestsForFile(file, owner) : repositoryTargetedTestsForFile(file);
    if (tests.length === 0) {
      continue;
    }
    const selected = testsByWorkspace.get(workspaceName) ?? new Set();
    for (const test of tests) {
      selected.add(test);
    }
    testsByWorkspace.set(workspaceName, selected);
  }
  const appTests = testsByWorkspace.get('@topos/app');
  if (appTests && files.some((file) => normalized(file).startsWith('packages/topos-app/src/'))) {
    appTests.add('test/package/module-boundaries.test.ts');
  }
  return sorted(testsByWorkspace.keys()).map((name) => ({
    script: 'test:files',
    packages: [name],
    tests: sorted(testsByWorkspace.get(name)),
  }));
}

function manifestWithoutPortableScripts(text) {
  const manifest = JSON.parse(text);
  const scripts = { ...(manifest.scripts ?? {}) };
  delete scripts['package:portable'];
  delete scripts['test:portable'];
  return { ...manifest, scripts };
}

export function onlyPortableManifestScriptsChanged(before, after) {
  return isDeepStrictEqual(
    manifestWithoutPortableScripts(before),
    manifestWithoutPortableScripts(after),
  );
}

function isPortablePackagingScope(files, workspaces, portableManifestOnly) {
  const paths = files.map(normalized);
  const desktopFiles = paths.filter((file) => file.startsWith('packages/topos-desktop/'));
  const otherFiles = paths.filter((file) => !PORTABLE_DESKTOP_FILES.has(file));
  return (
    portableManifestOnly &&
    desktopFiles.length > 0 &&
    desktopFiles.every((file) => PORTABLE_DESKTOP_FILES.has(file)) &&
    !fullTestWorkspaceNames(otherFiles, workspaces).includes('topos-desktop')
  );
}

export function testPlansForChanges(files, names, workspaces, portableManifestOnly) {
  const fullTestAffected = new Set(fullTestWorkspaceNames(files, workspaces));
  const auditTests = auditTestsByConsumer(files, workspaces, names, fullTestAffected);
  const auditOnlySet = new Set(auditTests.keys());
  const targetedOnly = targetedWorkspaceNames(files, workspaces);
  const selected = new Set(
    names.filter(
      (name) => !auditOnlySet.has(name) && (!targetedOnly.has(name) || fullTestAffected.has(name)),
    ),
  );
  const portable =
    selected.has('topos-desktop') &&
    isPortablePackagingScope(files, workspaces, portableManifestOnly);
  const desktop = selected.delete('topos-desktop');
  const targeted = targetedTestPlansForChanges(files, workspaces, fullTestAffected);
  const targetedByPackage = new Map(targeted.map(({ packages, tests }) => [packages[0], tests]));
  return withBrowserTestPlans(
    [
      ...testPlansFor([...selected], workspaces, coverageWorkspaceNames(files, workspaces)),
      ...(desktop
        ? [{ script: portable ? 'test:portable' : 'test:desktop', packages: ['topos-desktop'] }]
        : []),
      ...targeted,
      ...[...auditTests].flatMap(([name, tests]) => {
        const remaining = tests.filter((test) => !targetedByPackage.get(name)?.includes(test));
        return remaining.length > 0
          ? [{ script: 'test:audit', packages: [name], tests: remaining }]
          : [];
      }),
    ],
    workspaces,
  );
}

export function coreTestPlansForChanges(files, scopeFiles, workspaces, portableManifestOnly) {
  const browserFiles = scopeFiles.filter(
    (file) => !['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'].includes(file),
  );
  const affected = affectedWorkspaceNames(browserFiles, workspaces);
  const legacy = testPlansForChanges(browserFiles, affected, workspaces, portableManifestOnly);
  const core = buildCorePlans(
    files,
    scopeFiles,
    workspaces,
    isPortablePackagingScope(scopeFiles, workspaces, portableManifestOnly),
  );
  return withLegacyBrowserPlans(core, legacy);
}

function pnpmResult(repoRoot, args, stdio = 'pipe') {
  return spawnSync('pnpm', args, {
    cwd: repoRoot,
    encoding: stdio === 'pipe' ? 'utf8' : undefined,
    stdio,
    shell: process.platform === 'win32',
  });
}

/**
 * 把一个路径化成**解开符号链接之后**的那一个。
 *
 * `pnpm list --json` 报回来的是 realpath，而 `repoRoot` 是调用方给的字面路径。两边不
 * 走同一次规范化时，`directory !== root` 与 `path.relative(repoRoot, directory)` 全都
 * 算错——macOS 的 `/var` 是 `/private/var` 的软链，`os.tmpdir()` 底下建的仓库因此
 * 逐条踩中：根包滤不掉、包目录变成一串 `../../..`，最终「这次推送涉及哪些包」恒为空，
 * 门禁静默放行。生产路径今天不会踩到（钩子传的是 `git rev-parse --show-toplevel`，
 * 那已经是 realpath），但两边各自规范化本身就是错的。
 *
 * **解不开就抛，不退回 `path.resolve`。** 退回等于把这里正要修的那个故障原样重演一遍：
 * 一侧是 realpath、另一侧不是，`ownerOf` 又归不了属，门禁又静默放行——而 `EACCES` /
 * `ELOOP` 这类错误恰恰是最该喊出来的。曾经写过「路径不存在时让后面真正读它的那一步去
 * 报错」，实测证伪：`repoRoot` 不存在时后面那一步给的是
 * `Cannot read properties of undefined`（`pnpmResult` 的 cwd 起不来，`result.stderr`
 * 是 undefined），而 `realpathSync` 自己抛的是一句点名了路径的 `ENOENT`。
 */
function canonical(target) {
  return realpathSync(path.resolve(target));
}

function workspaceDirectories(repoRoot) {
  const result = pnpmResult(repoRoot, ['list', '--recursive', '--depth', '-1', '--json']);
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || 'pnpm 无法枚举工作区');
  }
  const root = canonical(repoRoot);
  return JSON.parse(result.stdout)
    .map(({ path: directory }) => canonical(directory))
    .filter((directory) => directory !== root);
}

/** 通过 pnpm 的真实 workspace 枚举装载包名、脚本与依赖图。 */
export function loadWorkspacePackages(repoRoot) {
  // 与 `workspaceDirectories` 同一次规范化（见 `canonical`）：下面两处相对路径都以它为基准。
  const root = canonical(repoRoot);
  const loaded = workspaceDirectories(repoRoot).map((directory) => ({
    directory,
    manifest: JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')),
  }));
  const workspaceNames = new Set(loaded.map(({ manifest }) => manifest.name));
  const packageSourceNames = new Set(
    loaded
      .filter(
        ({ directory }) =>
          normalized(path.relative(root, directory)).startsWith('packages/') &&
          existsSync(path.join(directory, 'src')),
      )
      .map(({ manifest }) => manifest.name),
  );
  return loaded.map(({ directory, manifest }) => {
    const declared = {
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    };
    const implicit = IMPLICIT_RUNTIME_DEPENDENCIES.get(manifest.name) ?? [];
    const declaredTestDependencies = Object.keys(manifest.devDependencies ?? {}).filter(
      (name) => workspaceNames.has(name) && !NON_TEST_WORKSPACE_DEV_DEPENDENCIES.has(name),
    );
    return {
      name: manifest.name,
      directory: normalized(path.relative(root, directory)),
      absoluteDirectory: directory,
      runtimeDependencies: sorted(new Set([...Object.keys(declared), ...implicit])),
      sourceAuditDependencies: sorted(
        sourceAuditDependencies(manifest.name, workspaceNames, packageSourceNames),
      ),
      testDependencies: sorted(declaredTestDependencies),
      scripts: Object.keys(manifest.scripts ?? {}),
      configDependencies: configDependenciesOf(root, normalized(path.relative(root, directory))),
      buildOverridesPaths: buildOverridesPathsIn(directory),
      isPlugin: manifest.toposPlugin !== null && typeof manifest.toposPlugin === 'object',
      isPlatform: isPlatformDirectory(directory),
    };
  });
}

function portableManifestOnlyForPush(files, updates, repoRoot, remoteName) {
  if (!files.includes(DESKTOP_MANIFEST)) {
    return true;
  }
  for (const update of updates) {
    const base = baseForUpdate(repoRoot, remoteName, update);
    if (!base) {
      return false;
    }
    const before = git(repoRoot, ['show', `${base}:${DESKTOP_MANIFEST}`], true);
    const after = git(repoRoot, ['show', `${update.localSha}:${DESKTOP_MANIFEST}`], true);
    if (before === null || after === null || !onlyPortableManifestScriptsChanged(before, after)) {
      return false;
    }
  }
  return true;
}

export function runPlan(plan, repoRoot, invoke = pnpmResult, platform = process.platform) {
  return runTestBatches(plan.script, pnpmBatchesForPlan(plan, platform), (args) =>
    invoke(repoRoot, args, 'inherit'),
  );
}

/** 完整执行一次 pre-push 选择与测试流程；依赖注入只用于验证真实接线。 */
export function runAffectedTestsForPush(
  input,
  repoRoot,
  remoteName,
  executePlan = runPlan,
  write = (message) => process.stdout.write(message),
  mode = 'full',
) {
  const updates = parsePushUpdates(input);
  validatePushContext(updates, repoRoot);
  const files = changedFilesForPush(updates, repoRoot, remoteName);
  const workspaces = withTsconfigPathsOnly(
    files,
    loadWorkspacePackages(repoRoot),
    updates,
    repoRoot,
    remoteName,
  );
  // 锁文件与根清单各自缩小到真正受影响的工作区清单；缩不了时原样保留，由全仓规则兜底。
  // Windows 原生模式不缩小根清单：换进来的工作区清单会被当成没有同行为用例的产线改动而阻断推送，
  // 保持主干的「全部受影响包类型检查」
  const lockScoped = scopeFilesForPush(files, updates, repoRoot, remoteName, workspaces);
  const scopeFiles =
    mode === 'native-windows'
      ? lockScoped
      : scopeRootManifestForPush(lockScoped, updates, repoRoot, remoteName, workspaces);
  const affected = affectedWorkspaceNames(scopeFiles, workspaces);
  // 锁文件与根清单缩小后可能把桌面清单换进范围；便携判定只看原始改动，看不到它，所以两者变化时都不走便携捷径
  const portableManifestOnly =
    !files.includes('pnpm-lock.yaml') &&
    !files.includes('package.json') &&
    portableManifestOnlyForPush(files, updates, repoRoot, remoteName);
  const planLegacy =
    mode === 'native-windows' ? nativeWindowsTestPlansForChanges : testPlansForChanges;
  const plans =
    mode === 'core'
      ? coreTestPlansForChanges(files, scopeFiles, workspaces, portableManifestOnly)
      : planLegacy(scopeFiles, affected, workspaces, portableManifestOnly);
  if (plans.length === 0) {
    validatePushContext(updates, repoRoot);
    write('本次推送未涉及工作区门禁，跳过测试与构建。\n');
    return { files, affected, plans };
  }
  const scopeProblem =
    // 覆盖率阻断按根清单缩小前的范围判定，与主干一致：根清单变化时主干全仓回归、不会因此阻断
    mode === 'full' ? longCoverageScopeProblem(lockScoped, workspaces) : null;
  if (scopeProblem) {
    throw new Error(scopeProblem);
  }
  write(`本次推送涉及的门禁包：${affected.join('、')}\n`);
  if (mode === 'native-windows') {
    write(
      '当前为 Windows 原生环境：不运行依赖 POSIX/WSL 的整包套件，改跑全影响面类型检查与本次行为用例。\n',
    );
  }
  write('本次推送执行计划：\n');
  for (const plan of plans) {
    for (const args of pnpmBatchesForPlan(plan)) {
      write(`- pnpm ${args.join(' ')}\n`);
    }
  }
  for (const plan of plans) {
    executePlan(plan, repoRoot);
    validatePushContext(updates, repoRoot);
  }
  return { files, affected, plans };
}
