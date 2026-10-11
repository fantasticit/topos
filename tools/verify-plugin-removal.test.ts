import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import {
  locateFailure,
  pruneAliasSource,
  pruneBundles,
  readWorkspace,
  removalPlan,
  stagedCatalogLeaks,
} from './plugin-removal-plan.mjs';
import { withoutGitRepositoryEnvironment } from './affected-push-git.mjs';
import {
  parseArguments,
  verifyPluginRemoval,
  type VerificationReport,
  type VerificationStep,
} from './verify-plugin-removal.mjs';

/*
 * 合成的迷你 workspace（不碰真仓库的包）：
 *
 *   alpha ← beta（生产）← epsilon（生产，传递）
 *   alpha ← gamma（开发）
 *   alpha ← delta（可选：不删，只降级）
 *   alpha ← @topos/plugin-acceptance（开发，豁免）
 *   @topos/host 以别名引用 alpha，但不在 package.json 里依赖它
 */
const ALPHA = '@fx/plugin-alpha';
const BETA = '@fx/plugin-beta';
const GAMMA = '@fx/plugin-gamma';
const DELTA = '@fx/plugin-delta';
const EPSILON = '@fx/plugin-epsilon';
const OTHER = '@fx/plugin-other';
const ACCEPTANCE = '@topos/plugin-acceptance';

const HOST_VITEST = `import path from 'node:path';

export default {
  resolve: {
    alias: {
      '@fx/plugin-alpha/node': path.resolve(
        __dirname,
        '../fx-plugin-alpha/src/node/index.ts',
      ),
      '@fx/plugin-alpha': path.resolve(__dirname, '../fx-plugin-alpha/src/index.ts'),
      '@test-plugin/alpha': path.resolve(__dirname, '../fx-plugin-alpha/src/plugin.ts'),
      '@fx/plugin-other': path.resolve(__dirname, '../fx-plugin-other/src/index.ts'),
    },
  },
  test: { coverage: { include: ['src/**', '../fx-plugin-alpha/**'] } },
};
`;

const HOST_TSCONFIG = {
  compilerOptions: {
    strict: true,
    paths: {
      '@fx/plugin-other': ['../fx-plugin-other/src/index.ts'],
      '@fx/plugin-alpha': ['../fx-plugin-alpha/src/index.ts'],
    },
  },
  include: ['src'],
};

const BUNDLES = {
  version: 1,
  profiles: {
    cli: { plugins: [{ package: ALPHA }, { package: BETA }, { package: OTHER }] },
    desktop: { plugins: [{ package: DELTA }, { package: ALPHA }, { package: EPSILON }] },
  },
};

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, undefined, 2)}\n`);
}

function pkg(
  name: string,
  options: { plugin?: boolean; fields?: Record<string, Record<string, string>> } = {},
): Record<string, unknown> {
  return {
    name,
    version: '0.0.1',
    ...(options.plugin === false ? {} : { toposPlugin: { protocol: '1.0' } }),
    ...options.fields,
  };
}

const ws = (...names: string[]) => Object.fromEntries(names.map((name) => [name, 'workspace:*']));

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
}

function runGit(cwd: string, ...args: string[]): string {
  const done = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  });
  if (done.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${done.stderr}`);
  }
  return done.stdout;
}

function makeWorkspace(extra: (root: string) => void = () => {}): string {
  const root = tempDir('removal-fixture-');
  writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
  writeJson(path.join(root, 'package.json'), { name: 'fixture-root', private: true });
  writeJson(path.join(root, 'distribution/topos-plugin-bundles.json'), BUNDLES);
  const at = (dir: string) => path.join(root, 'packages', dir, 'package.json');
  writeJson(at('core'), pkg('@topos/core', { plugin: false }));
  writeJson(
    at('host'),
    pkg('@topos/host', { plugin: false, fields: { dependencies: ws('@topos/core') } }),
  );
  writeFileSync(path.join(root, 'packages/host/vitest.config.ts'), HOST_VITEST);
  writeJson(path.join(root, 'packages/host/tsconfig.json'), HOST_TSCONFIG);
  writeJson(at('fx-plugin-alpha'), pkg(ALPHA, { fields: { dependencies: ws('@topos/core') } }));
  writeJson(at('fx-plugin-beta'), pkg(BETA, { fields: { dependencies: ws(ALPHA) } }));
  writeJson(at('fx-plugin-gamma'), pkg(GAMMA, { fields: { devDependencies: ws(ALPHA) } }));
  writeJson(at('fx-plugin-delta'), pkg(DELTA, { fields: { optionalDependencies: ws(ALPHA) } }));
  writeJson(at('fx-plugin-epsilon'), pkg(EPSILON, { fields: { dependencies: ws(BETA) } }));
  writeJson(at('fx-plugin-other'), pkg(OTHER));
  writeJson(
    at('acceptance'),
    pkg(ACCEPTANCE, { plugin: false, fields: { devDependencies: ws(ALPHA, OTHER) } }),
  );
  extra(root);
  runGit(root, 'init', '--quiet');
  runGit(root, 'config', 'user.name', 'Topos Test');
  runGit(root, 'config', 'user.email', 'tester@localhost');
  runGit(root, 'add', '-A');
  runGit(root, 'commit', '--quiet', '-m', '夹具');
  return root;
}

/** 原工作区的完整指纹：每个文件的内容摘要 + git 状态 + worktree 列表。 */
function fingerprint(root: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const full = path.join(dir, entry.name);
      if (entry.name === '.git') {
        continue;
      }
      if (entry.isDirectory()) {
        walk(full);
      } else {
        hash.update(path.relative(root, full)).update(readFileSync(full));
      }
    }
  };
  walk(root);
  hash.update(runGit(root, 'status', '--porcelain'));
  hash.update(
    String(
      runGit(root, 'worktree', 'list', '--porcelain')
        .split('\n')
        .filter((line) => line.startsWith('worktree ')).length,
    ),
  );
  return hash.digest('hex');
}

const node = (name: string, script: string): VerificationStep => ({
  name,
  command: process.execPath,
  args: ['-e', script],
});

const PASS = node('pass', 'process.exit(0)');

function cleanupKept(root: string, report: VerificationReport): void {
  spawnSync('git', ['worktree', 'remove', '--force', path.join(report.scratch, 'worktree')], {
    cwd: root,
  });
  rmSync(report.scratch, { recursive: true, force: true });
}

function verifyKept(
  root: string,
  options: Omit<Parameters<typeof verifyPluginRemoval>[0], 'repoRoot'>,
): VerificationReport {
  const report = verifyPluginRemoval({
    ...options,
    repoRoot: root,
    keep: true,
    scratchParent: tempDir('removal-scratch-'),
  });
  temps.push(report.scratch);
  return report;
}

describe('删除闭包', () => {
  test('--closure：生产与开发依赖者（含传递）一并删除，可选依赖者降级保留，豁免包只裁依赖', () => {
    const plan = removalPlan(readWorkspace(makeWorkspace()), [ALPHA], { closure: true });

    expect([...plan.removed].sort()).toEqual([ALPHA, BETA, EPSILON, GAMMA].sort());
    expect(plan.degraded).toEqual([{ from: DELTA, to: ALPHA, kind: 'optional' }]);
    expect(plan.exempt.map((edge) => edge.from)).toEqual([ACCEPTANCE]);
    expect(plan.blockers).toEqual([]);
    expect(plan.errors).toEqual([]);
  });

  test('不开 --closure：只删目标，生产与开发依赖者记为悬空', () => {
    const plan = removalPlan(readWorkspace(makeWorkspace()), [ALPHA]);

    expect(plan.removed).toEqual([ALPHA]);
    expect(plan.dangling).toEqual(
      expect.arrayContaining([
        { from: BETA, to: ALPHA, kind: 'production' },
        { from: GAMMA, to: ALPHA, kind: 'development' },
      ]),
    );
    expect(plan.dangling).toHaveLength(2);
    expect(plan.degraded.map((edge) => edge.from)).toEqual([DELTA]);
  });

  test('闭包触及平台包即阻断，并且不跑任何步骤', () => {
    const root = makeWorkspace((dir) =>
      writeJson(
        path.join(dir, 'packages/host/package.json'),
        pkg('@topos/host', { plugin: false, fields: { dependencies: ws(BETA) } }),
      ),
    );
    let ran = false;
    const report = verifyPluginRemoval({
      repoRoot: root,
      targets: [ALPHA],
      closure: true,
      scratchParent: tempDir('removal-scratch-'),
      steps: [{ name: 'never', check: () => ((ran = true), undefined) }],
    });

    expect(report.ok).toBe(false);
    expect(report.plan?.blockers).toEqual([{ from: '@topos/host', to: BETA, kind: 'production' }]);
    expect(report.firstFailure?.name).toBe('plan');
    expect(ran).toBe(false);
  });

  test('目标不是插件包时拒绝', () => {
    const plan = removalPlan(readWorkspace(makeWorkspace()), ['@topos/core', '@fx/missing']);

    expect(plan.errors).toHaveLength(2);
    expect(plan.removed).toEqual([]);
  });
});

describe('一次性 worktree 里的裁剪', () => {
  test('删目录、裁依赖、裁发行清单与别名，不碰无关条目', () => {
    const root = makeWorkspace();
    const report = verifyKept(root, { targets: [ALPHA], closure: true, steps: [PASS] });
    const tree = path.join(report.scratch, 'worktree');
    const read = (file: string) => readFileSync(path.join(tree, file), 'utf8');

    try {
      expect(report.ok).toBe(true);
      for (const dir of [
        'fx-plugin-alpha',
        'fx-plugin-beta',
        'fx-plugin-gamma',
        'fx-plugin-epsilon',
      ]) {
        expect(existsSync(path.join(tree, 'packages', dir))).toBe(false);
      }
      expect(
        JSON.parse(read('packages/fx-plugin-delta/package.json')).optionalDependencies,
      ).toEqual({});
      expect(JSON.parse(read('packages/acceptance/package.json')).devDependencies).toEqual(
        ws(OTHER),
      );

      const bundles = JSON.parse(read('distribution/topos-plugin-bundles.json'));
      expect(bundles.profiles.cli.plugins).toEqual([{ package: OTHER }]);
      expect(bundles.profiles.desktop.plugins).toEqual([{ package: DELTA }]);

      const vitest = read('packages/host/vitest.config.ts');
      expect(vitest).not.toMatch(/'@fx\/plugin-alpha|'@test-plugin\/alpha'/);
      expect(vitest).toContain("'@fx/plugin-other'");
      expect(vitest).toContain("'../fx-plugin-alpha/**'");
      expect(JSON.parse(read('packages/host/tsconfig.json')).compilerOptions.paths).toEqual({
        '@fx/plugin-other': ['../fx-plugin-other/src/index.ts'],
      });
    } finally {
      cleanupKept(root, report);
    }
  });

  test('--empty：不删任何目录，所有 profile 清空', () => {
    const root = makeWorkspace();
    const report = verifyKept(root, { empty: true, steps: [PASS] });
    const tree = path.join(report.scratch, 'worktree');

    try {
      expect(report.plan?.removed).toEqual([]);
      expect(existsSync(path.join(tree, 'packages/fx-plugin-alpha'))).toBe(true);
      const bundles = JSON.parse(
        readFileSync(path.join(tree, 'distribution/topos-plugin-bundles.json'), 'utf8'),
      );
      expect(
        Object.values(bundles.profiles).map(
          (profile) => (profile as { plugins: unknown[] }).plugins,
        ),
      ).toEqual([[], []]);
    } finally {
      cleanupKept(root, report);
    }
  });

  test('步骤在删除后的 worktree 里运行', () => {
    const root = makeWorkspace();
    const report = verifyPluginRemoval({
      repoRoot: root,
      targets: [ALPHA],
      scratchParent: tempDir('removal-scratch-'),
      steps: [
        node(
          'absent',
          "process.exit(require('fs').existsSync('packages/fx-plugin-alpha') ? 1 : 0)",
        ),
      ],
    });

    expect(report.ok).toBe(true);
  });
});

describe('失败定位与现场', () => {
  const failing = node(
    'typecheck',
    [
      "console.log('packages/host typecheck$ tsc --noEmit');",
      "console.log('src/a.ts(3,1): error TS2307: Cannot find module x');",
      "console.error(' ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @topos/host@0.0.1 typecheck: tsc --noEmit');",
      'process.exit(2);',
    ].join(''),
  );

  test('报告第一处失败的步骤、包与错误行，其后步骤跳过', () => {
    const root = makeWorkspace();
    const report = verifyPluginRemoval({
      repoRoot: root,
      targets: [ALPHA],
      closure: true,
      scratchParent: tempDir('removal-scratch-'),
      steps: [PASS, failing, PASS],
    });

    expect(report.ok).toBe(false);
    expect(report.steps.map((step) => step.status)).toEqual(['passed', 'failed', 'skipped']);
    expect(report.firstFailure?.name).toBe('typecheck');
    expect(report.firstFailure?.failure?.package).toBe('@topos/host');
    expect(report.firstFailure?.failure?.line).toMatch(/TS2307/);
  });

  test('缺省清理 worktree 与临时目录；--keep 保留现场与日志', () => {
    const root = makeWorkspace();
    const parent = tempDir('removal-scratch-');
    const cleaned = verifyPluginRemoval({
      repoRoot: root,
      targets: [ALPHA],
      scratchParent: parent,
      steps: [failing],
    });

    expect(existsSync(cleaned.scratch)).toBe(false);
    expect(runGit(root, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);

    const kept = verifyKept(root, { targets: [ALPHA], steps: [failing] });
    try {
      expect(existsSync(path.join(kept.scratch, 'worktree', 'packages/host'))).toBe(true);
      expect(kept.firstFailure?.log).toBeDefined();
      expect(readFileSync(kept.firstFailure?.log ?? '', 'utf8')).toMatch(/TS2307/);
    } finally {
      cleanupKept(root, kept);
    }
  });

  test('原工作区一个字节不动（即使步骤在 worktree 里改文件）', () => {
    const root = makeWorkspace();
    const before = fingerprint(root);
    verifyPluginRemoval({
      repoRoot: root,
      targets: [ALPHA],
      closure: true,
      scratchParent: tempDir('removal-scratch-'),
      steps: [node('touch', "require('fs').writeFileSync('pnpm-lock.yaml', 'rewritten')")],
    });

    expect(fingerprint(root)).toBe(before);
  });
});

describe('纯函数', () => {
  test('别名裁剪：跨行条目整段删除，对象值与非说明符键从不按值删除', () => {
    const result = pruneAliasSource(HOST_VITEST, [ALPHA], ['packages/fx-plugin-alpha']);

    expect([...result.keys].sort()).toEqual([
      '@fx/plugin-alpha',
      '@fx/plugin-alpha/node',
      '@test-plugin/alpha',
    ]);
    expect(result.text).toContain('alias: {');
    expect(result.text).toContain("include: ['src/**', '../fx-plugin-alpha/**']");
  });

  test('发行清单裁剪保留其它字段', () => {
    const pruned = JSON.parse(pruneBundles(JSON.stringify(BUNDLES), [BETA]));

    expect(pruned.version).toBe(1);
    expect(pruned.profiles.cli.plugins).toEqual([{ package: ALPHA }, { package: OTHER }]);
  });

  test('失败定位读得出 pnpm 的失败包；没有可识别行时 line 为空', () => {
    expect(locateFailure(' ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @a/b@1.2.3 build: tsc').package).toBe(
      '@a/b',
    );
    expect(locateFailure('all good\n').line).toBeUndefined();
    const vitest = locateFailure(
      [
        ' ❯ test/a.test.ts (1 test | 1 failed)',
        ' FAIL  test/a.test.ts > 某条用例',
        'Error: 炸了',
        ' ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL  @a/b@0.0.1 test: `vitest run`',
      ].join('\n'),
    );
    expect(vitest.line).toMatch(/^FAIL/);
    expect(vitest.script).toBe('test');
  });

  test('暂存目录残留只认条目与依赖闭包，不把留下来的插件对被删包的可选声明当泄漏', () => {
    const optionalOnly = {
      entries: [
        {
          manifest: { id: OTHER, capability: { dependencies: [{ id: ALPHA, required: false }] } },
          dependencyClosure: [],
        },
      ],
    };
    expect(stagedCatalogLeaks(optionalOnly, [ALPHA])).toEqual([]);
    expect(
      stagedCatalogLeaks(
        {
          entries: [
            { manifest: { id: ALPHA } },
            { manifest: { id: OTHER }, dependencyClosure: [BETA] },
          ],
        },
        [ALPHA, BETA],
      ),
    ).toEqual([ALPHA, BETA]);
  });

  test('参数：目标与 --empty 二选一', () => {
    expect(parseArguments([ALPHA, '--closure', '--keep'])).toMatchObject({
      targets: [ALPHA],
      closure: true,
      keep: true,
    });
    expect(parseArguments(['--empty'])).toMatchObject({ empty: true, targets: [] });
    expect(() => parseArguments([])).toThrow();
    expect(() => parseArguments(['--empty', ALPHA])).toThrow();
    expect(() => parseArguments(['--bogus', ALPHA])).toThrow();
  });
});
