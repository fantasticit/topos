#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ZERO_OID = /^0+$/;
const FULL_SUITE_FILES = new Set(['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']);
const IMPLICIT_RUNTIME_DEPENDENCIES = new Map([
  // 桌面测试会先打包界面与 host；这条构建依赖目前没有写进 package.json。
  ['topos-desktop', ['@topos/app', '@topos/host']],
]);

const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');
const sorted = (values) => [...values].sort((left, right) => left.localeCompare(right));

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

/** 根据精确文件清单计算应运行用例的工作区；产线改动会扩散到运行时反向依赖。 */
export function affectedWorkspaceNames(files, workspaces) {
  const paths = files.map(normalized);
  if (paths.some((file) => FULL_SUITE_FILES.has(file))) {
    return sorted(workspaces.map(({ name }) => name));
  }

  const direct = new Set();
  const production = new Set();
  for (const file of paths) {
    const owner = ownerOf(file, workspaces);
    if (!owner || isDocumentationFile(file, owner)) {
      continue;
    }
    direct.add(owner.name);
    if (!isTestFile(file, owner)) {
      production.add(owner.name);
    }
  }
  return sorted(new Set([...direct, ...reverseDependentsOf(production, workspaces)]));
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

function childDirectories(parent) {
  if (!existsSync(parent)) {
    return [];
  }
  return readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parent, entry.name));
}

function manifestDirectories(repoRoot) {
  const packages = childDirectories(path.join(repoRoot, 'packages'));
  const tools = path.join(repoRoot, 'tools');
  return [...packages, tools, ...childDirectories(tools)].filter((directory) =>
    existsSync(path.join(directory, 'package.json')),
  );
}

/** 从当前 workspace 清单装载包名、脚本与运行时依赖图。 */
export function loadWorkspacePackages(repoRoot) {
  return manifestDirectories(repoRoot).map((directory) => {
    const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));
    const declared = {
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    };
    const implicit = IMPLICIT_RUNTIME_DEPENDENCIES.get(manifest.name) ?? [];
    return {
      name: manifest.name,
      directory: normalized(path.relative(repoRoot, directory)),
      runtimeDependencies: sorted(new Set([...Object.keys(declared), ...implicit])),
      scripts: Object.keys(manifest.scripts ?? {}),
    };
  });
}

function git(repoRoot, args, allowFailure = false) {
  const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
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

/** 精确读取本次 push 的提交差异；新分支以远端默认分支的 merge-base 为基线。 */
export function changedFilesForPush(updates, repoRoot, remoteName) {
  const files = new Set();
  for (const update of updates) {
    let output;
    if (ZERO_OID.test(update.remoteSha)) {
      const base = baseForNewBranch(repoRoot, remoteName, update.localSha);
      output = base
        ? git(repoRoot, ['diff', '--name-only', '-z', base, update.localSha, '--'])
        : git(repoRoot, ['ls-tree', '-r', '--name-only', '-z', update.localSha]);
    } else {
      output = git(repoRoot, [
        'diff',
        '--name-only',
        '-z',
        update.remoteSha,
        update.localSha,
        '--',
      ]);
    }
    for (const file of nulSeparated(output)) {
      files.add(file);
    }
  }
  return sorted(files);
}

function runPlan(plan, repoRoot) {
  const filters = plan.packages.flatMap((name) => ['--filter', name]);
  const args = ['--recursive', ...filters, 'run', plan.script];
  const result = spawnSync('pnpm', args, {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function runFromHook() {
  const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  const remoteName = process.argv[2] ?? 'origin';
  const updates = parsePushUpdates(readFileSync(0, 'utf8'));
  const files = changedFilesForPush(updates, repoRoot, remoteName);
  const workspaces = loadWorkspacePackages(repoRoot);
  const affected = affectedWorkspaceNames(files, workspaces);
  const plans = testPlansFor(affected, workspaces);
  if (plans.length === 0) {
    process.stdout.write('本次推送未涉及工作区用例，跳过测试。\n');
    return;
  }
  process.stdout.write(`本次推送涉及的测试包：${affected.join('、')}\n`);
  for (const plan of plans) {
    runPlan(plan, repoRoot);
  }
}

const launched =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (launched) {
  try {
    runFromHook();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`无法确定受影响的测试范围：${message}\n`);
    process.exit(1);
  }
}
