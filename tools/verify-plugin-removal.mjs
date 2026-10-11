#!/usr/bin/env node
/**
 * 删包终验：在一次性 git worktree 里删掉指定插件包，验证平台仍能装、能构建、能类型检查、
 * 平台五包测试仍通过。原工作区一个字节都不动——所有删除、清单裁剪、别名裁剪与锁文件重写
 * 都发生在系统临时目录下的那份 worktree 里，结束后默认连同目录删除。
 *
 *   node tools/verify-plugin-removal.mjs <pluginPackage...> [--closure] [--keep] [--ref <rev>]
 *   node tools/verify-plugin-removal.mjs --empty [--keep] [--ref <rev>]
 *
 * - `--closure`：按 workspace 依赖图把依赖被删包的插件一并删除（生产与开发依赖）；可选依赖的
 *   依赖者不删，只裁掉那条依赖，并照常参与构建以验证降级。
 * - `--empty`：不删包，只把发行清单的所有 profile 清空，验证空 catalog 下平台照常工作。
 * - `--keep`：保留现场（worktree 与每一步的完整日志），路径打印在报告里。
 * - `--ref`：从哪个提交检出，缺省 `HEAD`（未提交的改动不在验证范围内）。
 *
 * 整套流程要几十分钟，不进 `pnpm test`；工具本身的行为由 `verify-plugin-removal.test.ts`
 * 在合成的迷你 workspace 上钉住。
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { withoutGitRepositoryEnvironment } from './affected-push-git.mjs';
import {
  BUNDLES_FILE,
  EXEMPT_PACKAGES,
  PLATFORM_PACKAGES,
  isAliasFile,
  locateFailure,
  pruneAliasSource,
  pruneBundles,
  prunePackageJson,
  readWorkspace,
  removalPlan,
  stagedCatalogLeaks,
} from './plugin-removal-plan.mjs';

const USAGE =
  '用法：verify-plugin-removal <pluginPackage...> [--closure] [--keep] [--ref <rev>]\n' +
  '      verify-plugin-removal --empty [--keep] [--ref <rev>]';

/** 桌面端暂存出的独立插件目录：删包后它里面不得再出现被删包。 */
const STAGED_CATALOG = 'packages/topos-desktop/src-tauri/plugin-catalog/plugin-catalog.json';

/** 空 catalog 模式额外跑的跨包验收用例。 */
const EMPTY_CATALOG_SUITE = {
  package: '@topos/plugin-acceptance',
  file: 'test/empty-catalog.test.ts',
};

export function parseArguments(argv) {
  const options = { targets: [], closure: false, empty: false, keep: false, ref: 'HEAD' };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--closure' || arg === '--empty' || arg === '--keep') {
      options[arg.slice(2)] = true;
    } else if (arg === '--ref' && argv[index + 1] !== undefined) {
      options.ref = argv[index + 1];
      index += 1;
    } else if (arg.startsWith('--')) {
      throw new Error(`未知参数 ${arg}\n${USAGE}`);
    } else {
      options.targets.push(arg);
    }
  }
  if (options.empty === options.targets.length > 0) {
    throw new Error(USAGE);
  }
  return options;
}

/** 生产环境的步骤表：安装 → 构建 → 类型检查 → 平台五包测试 → 暂存目录检查。 */
export function defaultSteps({ empty, forbidden }) {
  const exclude = EXEMPT_PACKAGES.flatMap((name) => ['--filter', `!${name}`]);
  const testOf = (name) => ({
    name: `test ${name}`,
    command: 'pnpm',
    args: ['--filter', name, 'run', 'test'],
  });
  const steps = [
    { name: 'install', command: 'pnpm', args: ['install', '--offline', '--no-frozen-lockfile'] },
    { name: 'build', command: 'pnpm', args: ['-r', ...exclude, 'run', 'build'] },
    { name: 'typecheck', command: 'pnpm', args: ['-r', ...exclude, 'run', 'typecheck'] },
    ...PLATFORM_PACKAGES.filter((name) => name !== 'topos-desktop').map(testOf),
    {
      name: 'test topos-desktop: prepare-bundle',
      command: 'pnpm',
      args: ['--filter', 'topos-desktop', 'exec', 'node', 'scripts/prepare-bundle.mjs'],
    },
    // 只跑 TS 一半；cargo 那一半要的 SDKROOT 由调用者经环境变量传入，这里不写死。
    {
      name: 'test topos-desktop: vitest',
      command: 'pnpm',
      args: ['--filter', 'topos-desktop', 'exec', 'vitest', 'run'],
    },
    { name: 'staged catalog', check: (root) => stagedCatalogProblem(root, forbidden) },
  ];
  if (empty) {
    steps.push({
      name: `test ${EMPTY_CATALOG_SUITE.package}: empty catalog`,
      command: 'pnpm',
      args: [
        '--filter',
        EMPTY_CATALOG_SUITE.package,
        'exec',
        'vitest',
        'run',
        EMPTY_CATALOG_SUITE.file,
      ],
    });
  }
  return steps;
}

function stagedCatalogProblem(root, forbidden) {
  const file = path.join(root, STAGED_CATALOG);
  if (!existsSync(file)) {
    return `未生成 ${STAGED_CATALOG}`;
  }
  const leaked = stagedCatalogLeaks(JSON.parse(readFileSync(file, 'utf8')), forbidden);
  return leaked.length === 0 ? undefined : `${STAGED_CATALOG} 仍含：${leaked.join(', ')}`;
}

/**
 * **剥掉调用方 hook 导出的仓库环境**：pre-push 里 `GIT_DIR` 等指向主仓库，不剥会让
 * 一次性 worktree 的 git 操作落到原仓库上（`affected-tests` 同一条纪律）。
 */
const GIT_ENV = withoutGitRepositoryEnvironment(process.env);

function git(cwd, args) {
  const done = spawnSync('git', args, { cwd, encoding: 'utf8', env: GIT_ENV });
  if (done.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败：${done.stderr.trim()}`);
  }
  return done.stdout;
}

function pruneDirectoryAliases(root, dir, plan) {
  const absolute = path.join(root, dir);
  const edits = [];
  for (const fileName of readdirSync(absolute).filter(isAliasFile)) {
    const file = path.join(absolute, fileName);
    const result = pruneAliasSource(readFileSync(file, 'utf8'), plan.removed, plan.removedDirs);
    if (result.keys.length > 0) {
      writeFileSync(file, result.text);
      edits.push({ file: path.posix.join(dir, fileName), keys: result.keys });
    }
  }
  return edits;
}

/** 在一次性 worktree 里落实删除计划。返回改动过的文件（相对路径）。 */
export function applyPlan(root, plan, workspace, options = {}) {
  const edits = [];
  const remaining = workspace.filter((pkg) => !plan.removed.includes(pkg.name));
  for (const dir of plan.removedDirs) {
    rmSync(path.join(root, dir), { recursive: true, force: true });
  }
  for (const dir of ['.', ...remaining.map((pkg) => pkg.dir)]) {
    const manifest = path.join(root, dir, 'package.json');
    const pruned = existsSync(manifest)
      ? prunePackageJson(readFileSync(manifest, 'utf8'), plan.removed)
      : undefined;
    if (pruned !== undefined) {
      writeFileSync(manifest, pruned);
      edits.push({ file: path.posix.join(dir, 'package.json'), keys: [] });
    }
    edits.push(...pruneDirectoryAliases(root, dir, plan));
  }
  const bundles = path.join(root, BUNDLES_FILE);
  if (existsSync(bundles)) {
    writeFileSync(bundles, pruneBundles(readFileSync(bundles, 'utf8'), plan.removed, options));
    edits.push({ file: BUNDLES_FILE, keys: [] });
  }
  return edits;
}

function bundledPackages(root) {
  const file = path.join(root, BUNDLES_FILE);
  if (!existsSync(file)) {
    return [];
  }
  const profiles = Object.values(JSON.parse(readFileSync(file, 'utf8')).profiles ?? {});
  return [
    ...new Set(
      profiles.flatMap((profile) => (profile.plugins ?? []).map((entry) => entry.package)),
    ),
  ];
}

function runStep(step, root, logDir) {
  const started = Date.now();
  if (step.check !== undefined) {
    const problem = step.check(root);
    const failure = problem === undefined ? undefined : { line: problem, tail: problem };
    return {
      name: step.name,
      status: problem === undefined ? 'passed' : 'failed',
      durationMs: Date.now() - started,
      failure,
    };
  }
  const done = spawnSync(step.command, step.args, {
    cwd: root,
    encoding: 'utf8',
    env: GIT_ENV,
    maxBuffer: 512 * 1024 * 1024,
  });
  const output = `${done.stdout ?? ''}${done.stderr ?? ''}${done.error ? String(done.error) : ''}`;
  const logFile = path.join(logDir, `${step.name.replace(/[^\w.-]+/g, '_')}.log`);
  writeFileSync(logFile, output);
  const ok = done.status === 0;
  return {
    name: step.name,
    status: ok ? 'passed' : 'failed',
    durationMs: Date.now() - started,
    log: logFile,
    failure: ok ? undefined : locateFailure(output),
  };
}

function cleanup(repoRoot, scratch, worktree) {
  spawnSync('git', ['worktree', 'remove', '--force', worktree], {
    env: GIT_ENV,
    cwd: repoRoot,
    encoding: 'utf8',
  });
  rmSync(scratch, { recursive: true, force: true });
  spawnSync('git', ['worktree', 'prune'], { cwd: repoRoot, encoding: 'utf8', env: GIT_ENV });
}

function runSteps(steps, worktree, logDir, onStep) {
  const results = [];
  for (const step of steps) {
    if (results.some((result) => result.status === 'failed')) {
      results.push({ name: step.name, status: 'skipped', durationMs: 0 });
      continue;
    }
    onStep?.(step.name);
    results.push(runStep(step, worktree, logDir));
  }
  return results;
}

/**
 * 跑一次删包终验。`steps` 可注入：用例用几条 `node -e` 代替真的安装与构建，
 * 守的是计划、裁剪、失败定位与现场处置，不是 pnpm 本身。
 */
export function verifyPluginRemoval(options) {
  const repoRoot = path.resolve(options.repoRoot);
  const scratch = mkdtempSync(
    path.join(options.scratchParent ?? os.tmpdir(), 'topos-plugin-removal-'),
  );
  const worktree = path.join(scratch, 'worktree');
  const logDir = path.join(scratch, 'logs');
  mkdirSync(logDir);
  const report = {
    mode: options.empty ? 'empty' : 'remove',
    scratch,
    kept: options.keep === true,
    steps: [],
  };
  try {
    git(repoRoot, ['worktree', 'add', '--detach', worktree, options.ref ?? 'HEAD']);
    const workspace = readWorkspace(worktree);
    const plan = removalPlan(workspace, options.targets ?? [], options);
    const forbidden = options.empty ? bundledPackages(worktree) : plan.removed;
    report.plan = plan;
    if (plan.errors.length > 0 || plan.blockers.length > 0) {
      report.steps.push({
        name: 'plan',
        status: 'failed',
        durationMs: 0,
        failure: planFailure(plan),
      });
      return finish(report);
    }
    report.edits = applyPlan(worktree, plan, workspace, { empty: options.empty === true });
    const steps = options.steps ?? defaultSteps({ empty: options.empty === true, forbidden });
    report.steps = runSteps(steps, worktree, logDir, options.onStep);
    return finish(report);
  } finally {
    if (options.keep !== true) {
      cleanup(repoRoot, scratch, worktree);
    }
  }
}

function planFailure(plan) {
  const lines = [
    ...plan.errors,
    ...plan.blockers.map(
      (edge) => `${edge.from} 以${KIND_LABEL[edge.kind]}依赖 ${edge.to}，不能随之删除`,
    ),
  ];
  return { line: lines[0], tail: lines.join('\n') };
}

function finish(report) {
  report.ok = report.steps.length > 0 && report.steps.every((step) => step.status === 'passed');
  report.firstFailure = report.steps.find((step) => step.status === 'failed');
  return report;
}

const KIND_LABEL = { production: '生产', development: '开发', optional: '可选' };

function edgeLines(title, edges) {
  return edges.length === 0
    ? []
    : [
        `${title}：`,
        ...edges.map((edge) => `  ${edge.from} →（${KIND_LABEL[edge.kind]}）${edge.to}`),
      ];
}

/** 人读的报告。 */
export function formatReport(report) {
  const plan = report.plan ?? { removed: [], degraded: [], dangling: [], blockers: [], exempt: [] };
  const lines = [
    `模式：${report.mode === 'empty' ? '空发行清单' : '删包'}`,
    ...(report.mode === 'empty' ? [] : [`删除：${plan.removed.join(', ') || '（无）'}`]),
    ...edgeLines('可选依赖降级（保留并构建）', plan.degraded),
    ...edgeLines('悬空依赖（未开 --closure）', plan.dangling),
    ...edgeLines('阻断', plan.blockers),
    ...(report.edits ?? [])
      .filter((edit) => edit.keys.length > 0)
      .map((edit) => `裁剪别名 ${edit.file}：${edit.keys.join(', ')}`),
    '步骤：',
    ...report.steps.map(
      (step) =>
        `  ${step.status === 'passed' ? '通过' : STATUS_LABEL[step.status]}  ${step.name}（${Math.round(step.durationMs / 1000)}s）`,
    ),
  ];
  const failed = report.firstFailure;
  if (failed !== undefined) {
    const where =
      failed.failure?.package === undefined
        ? ''
        : `${failed.failure.package} ${failed.failure.script ?? ''}`.trim();
    lines.push(`第一处失败：${failed.name}${where === '' ? '' : `（${where}）`}`);
    lines.push(`  ${failed.failure?.line ?? '（输出里没有可识别的错误行）'}`);
    lines.push('--- 输出末尾 ---', failed.failure?.tail ?? '');
  }
  lines.push(
    report.kept
      ? `现场已保留：${report.scratch}`
      : '现场已清理（加 --keep 保留 worktree 与完整日志）',
  );
  lines.push(report.ok ? '结论：通过' : '结论：失败');
  return lines.join('\n');
}

const STATUS_LABEL = { failed: '失败', skipped: '跳过', passed: '通过' };

const invoked = process.argv[1] === undefined ? '' : path.resolve(process.argv[1]);
if (invoked === fileURLToPath(import.meta.url)) {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const report = verifyPluginRemoval({
    ...options,
    repoRoot,
    onStep: (name) => console.log(`[verify-plugin-removal] ${name} …`),
  });
  console.log(formatReport(report));
  process.exit(report.ok ? 0 : 1);
}
