#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';

const ZERO_OID = /^0+$/;
const GIT_REPOSITORY_ENVIRONMENT = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
];
const FULL_SUITE_FILES = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']);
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
  // 界面生产构建另行显式运行，不应因此扩散到原生壳、sidecar 和 Rust 门禁。
  ['topos-desktop', ['@topos/host']],
]);
const PRODUCTION_BUILD_PACKAGES = new Set(['@topos/app']);
const SOURCE_AUDIT_TESTS = new Map([
  [
    '@topos/app',
    [
      'test/tool-labels.test.ts',
      'test/plugin-display-vocabulary.test.ts',
      'test/kernel-plugin-registers-parity.test.ts',
      'test/user-stop-reason-single-source.test.ts',
      'test/vite-plugin-host.test.ts',
    ],
  ],
  [
    '@topos/core',
    [
      'test/session/model-visible.test.ts',
      'test/package/command-tool-vocabulary.test.ts',
      'test/package/windows-hide.test.ts',
    ],
  ],
  ['@topos/doctor', ['test/package/single-sandbox-probe.test.ts']],
  ['topos-desktop', ['test/brand-name.test.ts', 'test/page-credentials.test.ts']],
]);

const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');
const sorted = (values) => [...values].sort((left, right) => left.localeCompare(right));

/** 在指定目录发现 Git 仓库，不能沿用调用方 hook 指向的仓库与索引。 */
export function withoutGitRepositoryEnvironment(environment) {
  const clean = { ...environment };
  for (const name of GIT_REPOSITORY_ENVIRONMENT) {
    delete clean[name];
  }
  return clean;
}

/** 解析 Git pre-push 通过 stdin 传入的 ref 更新。 */
export function parsePushUpdates(input) {
  return input
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/u);
      if (!localRef || !localSha || !remoteRef || !remoteSha) {
        throw new Error(`无法解析 pre-push 输入：${line}`);
      }
      return { localRef, localSha, remoteRef, remoteSha };
    })
    .filter(({ localSha }) => !ZERO_OID.test(localSha));
}

/** 当前工作树必须与所有待推 ref 指向同一提交，否则测试结果不能证明待推内容。 */
export function pushContextProblem(localCommits, headSha, worktreeStatus) {
  if (localCommits.some((sha) => sha !== headSha)) {
    return '待推送 ref 未全部指向当前 HEAD；请检出对应提交后分别推送。';
  }
  if (worktreeStatus.trim()) {
    return '工作树包含未提交改动；请提交或暂存到别处后再推送。';
  }
  return null;
}

function ownerOf(file, workspaces) {
  const target = normalized(file);
  return [...workspaces]
    .sort((left, right) => right.directory.length - left.directory.length)
    .find(({ directory }) => target === directory || target.startsWith(`${directory}/`));
}

function isTestFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return relative.startsWith('test/');
}

function isDocumentationFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  return relative === 'README.md';
}

function requiresFullSuite(file) {
  return FULL_SUITE_FILES.has(file);
}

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

function testDependentsOf(runtimeAffected, workspaces) {
  return new Set(
    workspaces
      .filter(({ testDependencies }) => testDependencies.some((name) => runtimeAffected.has(name)))
      .map(({ name }) => name),
  );
}

function isSourceAuditFile(file, workspace) {
  const relative = normalized(file).slice(workspace.directory.length + 1);
  const productionSource =
    relative.startsWith('src/') ||
    (workspace.name === '@topos/app' && relative === 'vite-plugin-host.ts');
  return productionSource && /\.tsx?$/u.test(relative);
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
  if (paths.some(requiresFullSuite)) {
    return sorted(workspaces.map(({ name }) => name));
  }

  const direct = new Set();
  const production = new Set();
  for (const file of paths) {
    const owner = ownerOf(file, workspaces);
    if (!owner) {
      if (file.endsWith('/package.json')) {
        return sorted(workspaces.map(({ name }) => name));
      }
      continue;
    }
    if (isDocumentationFile(file, owner)) {
      continue;
    }
    direct.add(owner.name);
    if (!isTestFile(file, owner)) {
      production.add(owner.name);
    }
  }
  const runtimeAffected = reverseDependentsOf(production, workspaces);
  const testAffected = testDependentsOf(runtimeAffected, workspaces);
  return sorted(new Set([...direct, ...runtimeAffected, ...testAffected]));
}

/** 根据精确文件清单计算应运行用例的工作区；产线改动会扩散到运行时反向依赖。 */
export function affectedWorkspaceNames(files, workspaces) {
  const paths = files.map(normalized);
  const fullTestAffected = fullTestWorkspaceNames(paths, workspaces);
  const sourceAuditAffected = sourceAuditDependentsOf(paths, workspaces);
  return sorted(new Set([...fullTestAffected, ...sourceAuditAffected]));
}

/** 把有覆盖率棘轮的包与仅有普通测试的工具包分开。 */
export function testPlansFor(names, workspaces) {
  const selected = new Set(names);
  const coverage = workspaces.filter(
    ({ name, scripts }) => selected.has(name) && scripts.includes('test:coverage'),
  );
  const plain = workspaces.filter(
    ({ name, scripts }) =>
      selected.has(name) && !scripts.includes('test:coverage') && scripts.includes('test'),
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

function productionBuildPlansForChanges(files, workspaces) {
  const changed = new Set();
  for (const file of files.map(normalized)) {
    const owner = ownerOf(file, workspaces);
    if (
      owner &&
      PRODUCTION_BUILD_PACKAGES.has(owner.name) &&
      !isTestFile(file, owner) &&
      !isDocumentationFile(file, owner) &&
      owner.scripts.includes('build')
    ) {
      changed.add(owner.name);
    }
  }
  return changed.size > 0 ? [{ script: 'build', packages: sorted(changed) }] : [];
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
  const sourceAuditAffected = sourceAuditDependentsOf(files, workspaces);
  const auditOnly = names.filter(
    (name) =>
      sourceAuditAffected.has(name) && !fullTestAffected.has(name) && SOURCE_AUDIT_TESTS.has(name),
  );
  const auditOnlySet = new Set(auditOnly);
  const selected = new Set(names.filter((name) => !auditOnlySet.has(name)));
  const portable =
    selected.has('topos-desktop') &&
    isPortablePackagingScope(files, workspaces, portableManifestOnly);
  if (portable) {
    selected.delete('topos-desktop');
  }
  return [
    ...productionBuildPlansForChanges(files, workspaces),
    ...testPlansFor([...selected], workspaces),
    ...(portable ? [{ script: 'test:portable', packages: ['topos-desktop'] }] : []),
    ...auditOnly.map((name) => ({
      script: 'test:audit',
      packages: [name],
      tests: [...SOURCE_AUDIT_TESTS.get(name)],
    })),
  ];
}

function pnpmResult(repoRoot, args, stdio = 'pipe') {
  return spawnSync('pnpm', args, {
    cwd: repoRoot,
    encoding: stdio === 'pipe' ? 'utf8' : undefined,
    stdio,
    shell: process.platform === 'win32',
  });
}

function workspaceDirectories(repoRoot) {
  const result = pnpmResult(repoRoot, ['list', '--recursive', '--depth', '-1', '--json']);
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || 'pnpm 无法枚举工作区');
  }
  const root = path.resolve(repoRoot);
  return JSON.parse(result.stdout)
    .map(({ path: directory }) => path.resolve(directory))
    .filter((directory) => directory !== root);
}

/**
 * 仓库里直接读其他包源码的审计测试；这些不是发布依赖，不能塞进 package.json。
 * 对应 app 的 tool-labels / plugin-display-vocabulary / kernel-plugin-registers-parity /
 * user-stop-reason-single-source / vite-plugin-host，core 的 model-visible，
 * command-tool-vocabulary / windows-hide，doctor 的 single-sandbox-probe，以及 desktop 的
 * brand-name / page-credentials。
 */
function sourceAuditDependencies(consumer, workspaceNames, packageSourceNames) {
  const internal = [...workspaceNames];
  if (consumer === '@topos/app') {
    return internal.filter(
      (name) =>
        name === '@topos/core' ||
        name === '@topos/cli' ||
        name === '@topos/host' ||
        name.startsWith('@topos/plugin-'),
    );
  }
  if (consumer === '@topos/core') {
    return [...packageSourceNames].filter((name) => name !== '@topos/core');
  }
  if (consumer === '@topos/doctor') {
    return [...packageSourceNames].filter(
      (name) => name !== '@topos/core' && name !== '@topos/doctor',
    );
  }
  if (consumer === 'topos-desktop') {
    return internal.filter((name) => name === '@topos/app');
  }
  return [];
}

/** 通过 pnpm 的真实 workspace 枚举装载包名、脚本与依赖图。 */
export function loadWorkspacePackages(repoRoot) {
  const loaded = workspaceDirectories(repoRoot).map((directory) => ({
    directory,
    manifest: JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')),
  }));
  const workspaceNames = new Set(loaded.map(({ manifest }) => manifest.name));
  const packageSourceNames = new Set(
    loaded
      .filter(
        ({ directory }) =>
          normalized(path.relative(repoRoot, directory)).startsWith('packages/') &&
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
      directory: normalized(path.relative(repoRoot, directory)),
      runtimeDependencies: sorted(new Set([...Object.keys(declared), ...implicit])),
      sourceAuditDependencies: sorted(
        sourceAuditDependencies(manifest.name, workspaceNames, packageSourceNames),
      ),
      testDependencies: sorted(declaredTestDependencies),
      scripts: Object.keys(manifest.scripts ?? {}),
    };
  });
}

function git(repoRoot, args, allowFailure = false) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  });
  if (result.status !== 0 && !allowFailure) {
    throw new Error(result.stderr.trim() || `git ${args.join(' ')} 执行失败`);
  }
  return result.status === 0 ? result.stdout : null;
}

function nulSeparated(output) {
  return output.split('\0').filter(Boolean).map(normalized);
}

function baseForNewBranch(repoRoot, remoteName, localSha) {
  const remoteHead = git(
    repoRoot,
    ['symbolic-ref', '--quiet', `refs/remotes/${remoteName}/HEAD`],
    true,
  )?.trim();
  const candidates = [
    remoteHead,
    `refs/remotes/${remoteName}/main`,
    `refs/remotes/${remoteName}/master`,
  ].filter(Boolean);
  for (const candidate of candidates) {
    const base = git(repoRoot, ['merge-base', localSha, candidate], true)?.trim();
    if (base) {
      return base;
    }
  }
  return null;
}

function baseForUpdate(repoRoot, remoteName, update) {
  if (ZERO_OID.test(update.remoteSha)) {
    return baseForNewBranch(repoRoot, remoteName, update.localSha);
  }
  const remoteKnown = git(repoRoot, ['cat-file', '-e', `${update.remoteSha}^{commit}`], true);
  if (remoteKnown === null) {
    throw new Error(`远端基线不在本地对象库；请先执行 git fetch ${remoteName} 后重试。`);
  }
  return update.remoteSha;
}

/** 精确读取本次 push 的提交差异；新分支以远端默认分支的 merge-base 为基线。 */
export function changedFilesForPush(updates, repoRoot, remoteName) {
  const files = new Set();
  for (const update of updates) {
    const base = baseForUpdate(repoRoot, remoteName, update);
    const output = base
      ? git(repoRoot, ['diff', '--name-only', '-z', base, update.localSha, '--'])
      : git(repoRoot, ['ls-tree', '-r', '--name-only', '-z', update.localSha]);
    for (const file of nulSeparated(output)) {
      files.add(file);
    }
  }
  return sorted(files);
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

function validatePushContext(updates, repoRoot) {
  if (updates.length === 0) {
    return;
  }
  const headSha = git(repoRoot, ['rev-parse', 'HEAD']).trim();
  const localCommits = updates.map(({ localSha }) =>
    git(repoRoot, ['rev-parse', `${localSha}^{commit}`]).trim(),
  );
  const worktreeStatus = git(repoRoot, ['status', '--porcelain', '--untracked-files=all']);
  const problem = pushContextProblem(localCommits, headSha, worktreeStatus);
  if (problem) {
    throw new Error(problem);
  }
}

export function pnpmArgsForPlan(plan) {
  if (plan.script === 'test:audit') {
    const [name] = plan.packages;
    if (!name || plan.packages.length !== 1 || !plan.tests?.length) {
      throw new Error('源码审计计划必须且只能指定一个包，并列出至少一份用例。');
    }
    return ['--filter', name, 'exec', 'vitest', 'run', ...plan.tests];
  }
  const filters = plan.packages.flatMap((name) => ['--filter', name]);
  return ['--recursive', ...filters, 'run', plan.script];
}

function runPlan(plan, repoRoot) {
  const result = pnpmResult(repoRoot, pnpmArgsForPlan(plan), 'inherit');
  if (result.status !== 0) {
    const exitCode = result.status ?? 1;
    const error = new Error(`${plan.script} 门禁失败（退出码 ${String(exitCode)}）`);
    error.exitCode = exitCode;
    throw error;
  }
}

/** 完整执行一次 pre-push 选择与测试流程；依赖注入只用于验证真实接线。 */
export function runAffectedTestsForPush(
  input,
  repoRoot,
  remoteName,
  executePlan = runPlan,
  write = (message) => process.stdout.write(message),
) {
  const updates = parsePushUpdates(input);
  validatePushContext(updates, repoRoot);
  const files = changedFilesForPush(updates, repoRoot, remoteName);
  const workspaces = loadWorkspacePackages(repoRoot);
  const affected = affectedWorkspaceNames(files, workspaces);
  const portableManifestOnly = portableManifestOnlyForPush(files, updates, repoRoot, remoteName);
  const plans = testPlansForChanges(files, affected, workspaces, portableManifestOnly);
  if (plans.length === 0) {
    validatePushContext(updates, repoRoot);
    write('本次推送未涉及工作区门禁，跳过测试与构建。\n');
    return { files, affected, plans };
  }
  write(`本次推送涉及的门禁包：${affected.join('、')}\n`);
  for (const plan of plans) {
    executePlan(plan, repoRoot);
    validatePushContext(updates, repoRoot);
  }
  return { files, affected, plans };
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  try {
    const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
    const remoteName = process.argv[2] ?? 'origin';
    runAffectedTestsForPush(readFileSync(0, 'utf8'), repoRoot, remoteName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`无法确定受影响的测试范围：${message}\n`);
    const exitCode =
      error && typeof error === 'object' && Number.isInteger(error.exitCode) ? error.exitCode : 1;
    process.exit(exitCode);
  }
}
