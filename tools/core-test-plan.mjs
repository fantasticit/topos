import {
  nativeWindowsTestPlansForChanges,
  usesTypecheckWithoutBehaviorTest,
} from './native-windows-test-plan.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assetAuditTestsOf,
  isDocumentationFile,
  isSourceAuditFile,
  isTestFile,
  ownerOf,
  pluginBoundaryAuditTestsOf,
  repositoryTargetedTestsForFile,
  SOURCE_AUDIT_TESTS,
  targetedTestsForFile,
} from './affected-test-scope.mjs';
import { withBrowserTestPlans } from './browser-test-plan.mjs';
import { baseForUpdate, git } from './affected-push-git.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(
  readFileSync(new URL('../control/rules/core-modules.json', import.meta.url)),
);
const governanceFiles = [
  'control/rules/core-modules.json',
  'tools/affected-tests',
  'tools/affected-push-git',
  'tools/pre-push',
  'tools/affected-test-',
  'tools/core-test-plan',
  'tools/push-test-batches',
  'tools/verify-affected',
  'control/flows/check.flow.yaml',
  'tools/native-windows-test-plan',
];
const rootInputs = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']);
const needsGlobalAudit = (files) => files.some((file) => rootInputs.has(file));
const hostAuditTests = [
  'test/package/layer-boundaries.test.ts',
  'test/package/dependency-audit.test.ts',
];
const needsHostAudit = (files) =>
  files.some(
    (file) =>
      rootInputs.has(file) ||
      file === 'packages/topos-host/package.json' ||
      file.startsWith('packages/topos-host/src/'),
  );
const governanceTests = [
  'affected-tests.test.ts',
  'affected-tests-receipt.test.ts',
  'core-test-plan.test.ts',
  'verify-affected.test.ts',
];
const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//u, '');
const matches = (file, prefixes) =>
  prefixes.some((prefix) =>
    prefix.endsWith('/') || !path.extname(prefix) ? file.startsWith(prefix) : file === prefix,
  );
const featurePath = (name) => `e2e/features/${name}.feature`;

function withoutRetiredFeatures(files) {
  const registered = new Set(manifest.bdd.map(({ feature }) => featurePath(feature)));
  return files
    .map(normalized)
    .filter(
      (file) =>
        !file.startsWith('e2e/features/') ||
        registered.has(file) ||
        existsSync(path.join(root, file)),
    );
}

export function selectBdd(changedFiles) {
  const files = changedFiles.map(normalized);
  const all = manifest.bdd.map(({ feature }) => featurePath(feature));
  const registered = new Set(all);
  for (const file of files.filter((candidate) => candidate.startsWith('e2e/features/'))) {
    if (!registered.has(file)) {
      throw new Error(`BDD 场景未登记：${file}`);
    }
  }
  const selected = new Set();
  for (const file of files) {
    if (
      rootInputs.has(file) ||
      matches(file, governanceFiles) ||
      (file.startsWith('e2e/') && !file.startsWith('e2e/features/'))
    ) {
      return all;
    }
    if (registered.has(file)) {
      selected.add(file);
      continue;
    }
    if (/\.md$/u.test(file)) {
      continue;
    }
    const hit = manifest.bdd.filter(({ sources }) => matches(file, sources));
    if (hit.length) {
      for (const { feature } of hit) {
        selected.add(featurePath(feature));
      }
    } else if (/^packages\/[^/]+\/src\/.*\.[cm]?[jt]sx?$/u.test(file)) {
      for (const feature of manifest.smoke) {
        selected.add(featurePath(feature));
      }
    }
  }
  return [...selected].sort();
}

export function coreVitestPlans(changedFiles, scopeFiles, workspaces, platform) {
  const files = changedFiles.map(normalized);
  const all = needsGlobalAudit(scopeFiles) || files.includes('control/rules/core-modules.json');
  return manifest.vitest.flatMap(({ sources, workspace, tests, windowsTests, windowsSources }) => {
    const owner = workspaces.find(({ name }) => name === workspace);
    if (!owner) {
      return [];
    }
    if (
      !all &&
      !files.some(
        (file) =>
          !/\.md$/u.test(file) &&
          (matches(file, platform === 'win32' ? (windowsSources ?? sources) : sources) ||
            matches(
              file,
              tests.map((test) => `${owner.directory}/${test}`),
            )),
      )
    ) {
      return [];
    }
    const targets = platform === 'win32' ? windowsTests : tests;
    for (const test of targets) {
      if (owner.absoluteDirectory && !existsSync(path.join(owner.absoluteDirectory, test))) {
        throw new Error(`核心测试目标不存在：${owner.directory}/${test}`);
      }
    }
    return [{ script: 'test:files', packages: [workspace], tests: targets }];
  });
}

function windowsCorePlans(files, scopeFiles, affected, workspaces) {
  const changed = [...new Set([...files, ...scopeFiles].map(normalized))];
  const features = selectBdd(withoutRetiredFeatures(changed));
  const coveredFiles = changed.filter(
    (file) =>
      manifest.vitest.some(
        ({ sources, workspace, windowsTests, windowsSources }) =>
          windowsTests.length &&
          matches(file, windowsSources ?? sources) &&
          workspaces.some(({ name }) => name === workspace),
      ) ||
      manifest.bdd.some(
        ({ feature, windowsSources }) =>
          features.includes(featurePath(feature)) && matches(file, windowsSources ?? []),
      ) ||
      (file.startsWith('tools/') && matches(file, governanceFiles)),
  );
  const vitest = coreVitestPlans(changed, scopeFiles, workspaces, 'win32');
  if (changed.some((file) => matches(file, governanceFiles))) {
    vitest.push({ script: 'test:files', packages: ['@topos/tools'], tests: governanceTests });
  }
  if (needsHostAudit(changed) && workspaces.some(({ name }) => name === '@topos/host')) {
    vitest.push({ script: 'test:files', packages: ['@topos/host'], tests: hostAuditTests });
    coveredFiles.push('packages/topos-host/package.json');
  }
  if (
    needsGlobalAudit(changed) &&
    workspaces.some(({ name }) => name === '@topos/plugin-acceptance')
  ) {
    vitest.push({
      script: 'test:files',
      packages: ['@topos/plugin-acceptance'],
      tests: ['test/package'],
    });
  }
  const plans = nativeWindowsTestPlansForChanges(scopeFiles, affected, workspaces, false, {
    vitest,
    coveredFiles,
  });
  return features.length
    ? [...plans, { script: 'test:bdd', packages: [], tests: features }]
    : plans;
}

function changedTests(files, workspaces, add) {
  const owners = new Set();
  for (const file of files) {
    const owner = ownerOf(file, workspaces);
    if (owner && isDocumentationFile(file, owner)) {
      continue;
    }
    const configured = owner
      ? targetedTestsForFile(file, owner)
      : repositoryTargetedTestsForFile(file);
    add(owner?.name ?? '@topos/tools', configured);
    if (!owner) {
      continue;
    }
    const relative = file.slice(owner.directory.length + 1);
    if (isSourceAuditFile(file, owner)) {
      owners.add(owner.name);
    }
    if (
      isTestFile(file, owner) &&
      /\.(?:test|spec)\.tsx?$/u.test(file) &&
      (!owner.absoluteDirectory || existsSync(path.join(owner.absoluteDirectory, relative)))
    ) {
      add(owner.name, [relative]);
    }
  }
  return owners;
}

function addArchitectureAudits(files, workspaces, owners, add) {
  const maps = [assetAuditTestsOf(files), pluginBoundaryAuditTestsOf(files, workspaces)];
  for (const map of maps) {
    for (const [name, tests] of map) {
      add(name, tests);
    }
  }
  const global = needsGlobalAudit(files);
  for (const workspace of workspaces) {
    if (global && workspace.name === '@topos/plugin-acceptance') {
      add(workspace.name, ['test/package']);
    }
    if (workspace.sourceAuditDependencies?.some((name) => owners.has(name))) {
      add(workspace.name, SOURCE_AUDIT_TESTS.get(workspace.name) ?? []);
    }
  }
  for (const owner of workspaces) {
    if (
      (!owners.has(owner.name) &&
        !files.some(
          (file) =>
            file.startsWith(`${owner.directory}/assets/`) ||
            file.startsWith(`${owner.directory}/prompts/`),
        )) ||
      !owner.absoluteDirectory
    ) {
      continue;
    }
    for (const test of ['test/domain-neutral.test.ts', 'test/builtin-skills.test.ts']) {
      if (existsSync(path.join(owner.absoluteDirectory, test))) {
        add(owner.name, [test]);
      }
    }
  }
  if (
    owners.has('@topos/core') ||
    files.some((file) => file.startsWith('packages/topos-core/prompts/'))
  ) {
    add('@topos/core', [
      'test/package/',
      'test/prompt/builtin-sections.test.ts',
      'test/composition/prompt-audits.test.ts',
      'test/composition/builtin-assets.test.ts',
    ]);
  }
  if (owners.has('@topos/cli')) {
    add('@topos/cli', ['test/package/']);
  }
  if (needsHostAudit(files) && workspaces.some(({ name }) => name === '@topos/host')) {
    add('@topos/host', hostAuditTests);
  }
  if (owners.has('@topos/app')) {
    add('@topos/app', ['test/package/module-boundaries.test.ts']);
  }
}

export function coreTestPlansForChanges(changedFiles, scopeFiles, workspaces, portable) {
  const files = [...new Set([...changedFiles, ...scopeFiles].map(normalized))];
  const selected = new Map();
  const add = (name, tests) => {
    if (!tests.length && !tests.size) {
      return;
    }
    const current = selected.get(name) ?? new Set();
    for (const test of tests) {
      current.add(test);
    }
    selected.set(name, current);
  };
  const typechecked = new Set();
  for (const file of files) {
    const owner = ownerOf(file, workspaces);
    if (
      owner?.scripts.includes('typecheck') &&
      !isTestFile(file, owner) &&
      !isDocumentationFile(file, owner) &&
      usesTypecheckWithoutBehaviorTest(file, owner)
    ) {
      typechecked.add(owner.name);
    }
  }
  const owners = changedTests(files, workspaces, add);
  addArchitectureAudits(files, workspaces, owners, add);
  for (const { packages, tests } of coreVitestPlans(files, scopeFiles, workspaces)) {
    add(packages[0], tests);
  }
  if (files.some((file) => matches(file, governanceFiles))) {
    add('@topos/tools', governanceTests);
  }
  const native =
    owners.has('topos-desktop') ||
    files.some(
      (file) =>
        /^(?:packages\/topos-desktop\/(?:src-tauri|scripts)\/|packages\/topos-desktop\/(?:package\.json|tsconfig(?:\.[a-z-]+)?\.json|test\/sidecar-bundle\.test\.ts|vitest(?:\.[a-z-]+)?\.config\.ts)$)/u.test(
          file,
        ) && !/\.md$/u.test(file),
    );
  if (native) {
    selected.delete('topos-desktop');
  }
  const plans = [...selected]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, tests]) => ({
      script: 'test:files',
      packages: [name],
      tests: [...tests].sort(),
    }));
  if (typechecked.size > 0) {
    plans.push({ script: 'typecheck', packages: [...typechecked].sort() });
  }
  if (native) {
    plans.push({
      script: portable ? 'test:portable' : 'test:desktop',
      packages: ['topos-desktop'],
    });
  }
  const features = selectBdd(withoutRetiredFeatures(files));
  if (features.length) {
    plans.push({ script: 'test:bdd', packages: [], tests: features });
  }
  return withBrowserTestPlans(plans, workspaces);
}

export function createCoreTestPlanner({
  affectedWorkspaceNames,
  testPlansForChanges,
  isPortablePackagingScope,
}) {
  return (files, scopeFiles, workspaces, portableManifestOnly, platform = process.platform) => {
    const affected = affectedWorkspaceNames(scopeFiles, workspaces);
    if (platform === 'win32') {
      return windowsCorePlans(files, scopeFiles, affected, workspaces);
    }
    const portable = isPortablePackagingScope(scopeFiles, workspaces, portableManifestOnly);
    const core = coreTestPlansForChanges(files, scopeFiles, workspaces, portable);
    const legacy = testPlansForChanges(scopeFiles, affected, workspaces, portableManifestOnly);
    return withLegacySpecializedPlans(core, legacy);
  };
}

export function withLegacySpecializedPlans(core, legacy) {
  const specialized = legacy.filter(({ script }) =>
    ['test:browser', 'test:desktop', 'test:portable'].includes(script),
  );
  const covered = new Set(
    specialized
      .filter(({ script, tests }) => script === 'test:browser' && !tests)
      .flatMap(({ packages }) => packages),
  );
  const keys = new Set(specialized.map((plan) => JSON.stringify(plan)));
  return [
    ...core.filter(
      (plan) =>
        !keys.has(JSON.stringify(plan)) &&
        (plan.script !== 'test:browser' || !covered.has(plan.packages[0])),
    ),
    ...specialized,
  ];
}

function gitFiles(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim());
  }
  return result.stdout.split('\0').filter(Boolean);
}

function main() {
  const args = process.argv.slice(2);
  const explicit = args.filter((arg) => arg !== '--run');
  const remote =
    git(root, ['remote', 'get-url', 'upstream'], true) === null ? 'origin' : 'upstream';
  const base =
    process.env.SUMI_BASE?.trim() ||
    baseForUpdate(root, remote, { localSha: 'HEAD', remoteSha: '0'.repeat(40) }) ||
    'HEAD';
  const files = explicit.length
    ? explicit
    : [
        ...gitFiles(['diff', '--name-only', '-z', '--no-renames', base, '--']),
        ...gitFiles(['ls-files', '-z', '--others', '--exclude-standard']),
      ];
  const features = selectBdd(explicit.length ? files : withoutRetiredFeatures(files));
  if (!features.length) {
    console.log('本次改动未命中核心 BDD 场景。');
    return;
  }
  console.log(`受影响 BDD：pnpm test:bdd ${features.join(' ')}`);
  if (args.includes('--run')) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--import',
        './e2e/register-source-exports.mjs',
        'e2e/run.mjs',
        ...features,
      ],
      { cwd: root, stdio: 'inherit' },
    );
    process.exitCode = result.status ?? 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
