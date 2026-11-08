import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { configDependenciesOf, workspacesReferencing } from './affected-config-references.mjs';
import {
  lockfileWorkspaceFiles,
  rootScriptChanges,
  scopeRootManifestForPush,
  workspacesReferencingScripts,
  affectedWorkspaceNames,
  changedFilesForPush,
  duplicatedCoverageFiles,
  duplicatedTargetKeys,
  loadWorkspacePackages,
  onlyPathsChanged,
  withTsconfigPathsOnly,
  longCoverageScopeProblem,
  onlyPortableManifestScriptsChanged,
  nativeWindowsTestPlansForChanges,
  parsePushUpdates,
  pnpmArgsForPlan,
  pnpmBatchesForPlan,
  runPlan,
  pushContextProblem,
  withoutGitRepositoryEnvironment,
  runAffectedTestsForPush,
  testPlansFor,
  testPlansForChanges,
  type WorkspacePackage,
} from './affected-tests.mjs';

function runGit(directory: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd: directory,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  }).trim();
}

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

describe('浏览器与原生窗口回归接入推送门禁', () => {
  const browserTest = 'test/integration/capability-scroll.browser.test.ts';
  const dialogTest = 'test/integration/capability-model-dialog.browser.test.ts';
  const css = 'packages/topos-app/src/features/capabilities/ui/capability-pane.module.css';

  test('Windows 样式改动使用浏览器入口，不混入普通 Vitest', () => {
    const packages = repositoryWorkspaces();
    const plans = nativeWindowsTestPlansForChanges([css], ['@topos/app'], packages);
    const browserPlan = {
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: [dialogTest, browserTest],
    };
    expect(plans).toContainEqual(browserPlan);
    expect(plans.filter((plan) => plan.script === 'test:files')).not.toContainEqual(
      expect.objectContaining({ tests: expect.arrayContaining([browserTest]) }),
    );
    expect(pnpmArgsForPlan(plans.find((plan) => plan.script === browserPlan.script)!)).toEqual([
      '--filter',
      '@topos/app',
      'run',
      'test:browser',
      dialogTest,
      browserTest,
    ]);
  });

  test('完整门禁的精确回归也调用浏览器入口', () => {
    const packages = repositoryWorkspaces();
    expect(testPlansForChanges([css], ['@topos/app'], packages, false)).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: [dialogTest, browserTest],
    });
  });

  test('依赖锁变化时完整回归包含整套浏览器测试', () => {
    const packages = repositoryWorkspaces();
    expect(testPlansForChanges(['pnpm-lock.yaml'], ['@topos/app'], packages, false)).toContainEqual(
      {
        script: 'test:browser',
        packages: ['@topos/app'],
      },
    );
  });

  test('插件验收整包回归包含独立的真实浏览器入口', () => {
    const packages = repositoryWorkspaces();
    expect(
      testPlansForChanges(['pnpm-lock.yaml'], ['@topos/plugin-acceptance'], packages, false),
    ).toContainEqual({ script: 'test:browser', packages: ['@topos/plugin-acceptance'] });
  });

  test('共享页签源码只跑已登记的真实消费者用例', () => {
    const packages = repositoryWorkspaces();
    const files = ['packages/topos-ui/src/shared/ui/PaneTabs.tsx'];
    const names = affectedWorkspaceNames(files, packages);
    const plans = testPlansForChanges(files, names, packages, false);
    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/ui'],
      tests: ['test/shared/ui/pane-tabs.test.ts'],
    });
    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/app'],
      tests: ['test/integration/model-library.test.tsx'],
    });
    expect(plans).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: ['test/integration/tab-body-rhythm.browser.test.ts'],
    });
    expect(plans.filter((plan) => plan.tests === undefined)).toEqual([]);
    expect(names).not.toContain('@topos/connector-feishu');
  });

  test('共享文件预览保留资料库的实际浏览器消费用例', () => {
    const packages = repositoryWorkspaces();
    const files = ['packages/topos-ui/src/shared/file-preview/ui/FilePreviewPane.tsx'];
    const names = affectedWorkspaceNames(files, packages);
    for (const plans of [
      testPlansForChanges(files, names, packages, false),
      nativeWindowsTestPlansForChanges(files, names, packages),
    ]) {
      expect(plans).toContainEqual({
        script: 'test:browser',
        packages: ['@topos/plugin-artifact'],
        tests: ['test/surface/library/browser/library-preview.browser.test.ts'],
      });
      expect(plans).toContainEqual(
        expect.objectContaining({
          script: 'test:browser',
          packages: ['@topos/app'],
          tests: expect.arrayContaining(['test/integration/workspace-file-links.browser.test.ts']),
        }),
      );
      expect(plans.filter(({ script }) => script === 'test' || script === 'test:coverage')).toEqual(
        [],
      );
    }
  });

  test('文件预览的纯 CSS 审计只跟随样式改动', () => {
    const packages = repositoryWorkspaces();
    const audit = 'test/integration/library-preview-overflow.test.ts';
    const plansFor = (file: string) => {
      const files = [`packages/topos-ui/src/shared/file-preview/ui/${file}`];
      return testPlansForChanges(
        files,
        affectedWorkspaceNames(files, packages),
        packages,
        false,
      ).flatMap((plan) => plan.tests ?? []);
    };
    expect(plansFor('FilePreviewPane.tsx')).not.toContain(audit);
    expect(plansFor('file-preview-pane.module.css')).toContain(audit);
  });

  test('Windows 可验证共享用例登记表和命令接线自身的改动', () => {
    const packages = repositoryWorkspaces();
    const files = ['tools/shared-ui-test-targets.mjs', 'tools/push-test-batches.mjs'];
    const names = affectedWorkspaceNames(files, packages);
    expect(nativeWindowsTestPlansForChanges(files, names, packages)).toContainEqual({
      script: 'test:files',
      packages: ['@topos/tools'],
      tests: ['affected-tests.test.ts'],
    });
  });

  test('共享界面缺少用例登记时拒绝使用整包回归兜底', () => {
    const packages = repositoryWorkspaces();
    const files = ['packages/topos-ui/src/shared/ui/unmapped.tsx'];
    const names = affectedWorkspaceNames(files, packages);
    expect(() => testPlansForChanges(files, names, packages, false)).toThrow('unmapped.tsx');
    expect(() => nativeWindowsTestPlansForChanges(files, names, packages)).toThrow('unmapped.tsx');
  });

  test('桌面整包计划和 Windows 原生源码改动均走无需构建的入口', () => {
    const packages = repositoryWorkspaces();
    const files = ['packages/topos-desktop/src-tauri/src/window_rescue.rs'];
    const plans = [
      ...testPlansForChanges(files, ['topos-desktop'], packages, false),
      ...nativeWindowsTestPlansForChanges(files, ['topos-desktop'], packages),
    ];
    const desktop = plans.filter((plan) => plan.script === 'test:desktop');
    expect(desktop).toHaveLength(2);
    for (const plan of desktop) {
      expect(pnpmArgsForPlan(plan)).toEqual([
        '--filter',
        'topos-desktop',
        'exec',
        'vitest',
        'run',
        '--config',
        'vitest.push.config.ts',
      ]);
    }
    expect(plans.flatMap((plan) => plan.tests ?? [])).not.toContain('test/window-rescue.test.ts');
  });

  test('整个壳入口改动在两种门禁都走桌面无构建测试', () => {
    const packages = repositoryWorkspaces();
    const files = ['packages/topos-desktop/src-tauri/src/lib.rs'];
    for (const plans of [
      testPlansForChanges(files, ['topos-desktop'], packages, false),
      nativeWindowsTestPlansForChanges(files, ['topos-desktop'], packages),
    ]) {
      expect(plans).toContainEqual({ script: 'test:desktop', packages: ['topos-desktop'] });
    }
  });
});

let cachedWorkspaces: WorkspacePackage[] | undefined;

function repositoryWorkspaces(): WorkspacePackage[] {
  cachedWorkspaces ??= loadWorkspacePackages(repoRoot);
  return cachedWorkspaces;
}

function withoutBoundaryAudit<T extends { script: string; packages: readonly string[] }>(
  plans: readonly T[],
): T[] {
  return plans.filter(
    (plan) => !(plan.script === 'test:audit' && plan.packages.includes('@topos/plugin-acceptance')),
  );
}

function fakePnpmEnvironment(binDirectory: string, workspaces: unknown): NodeJS.ProcessEnv {
  mkdirSync(binDirectory, { recursive: true });
  const implementation = path.join(binDirectory, 'fake-pnpm.mjs');
  const record = path.join(binDirectory, 'calls.jsonl');
  writeFileSync(
    implementation,
    [
      "import { appendFileSync } from 'node:fs';",
      'const args = process.argv.slice(2);',
      "if (args[0] === 'list') {",
      "  process.stdout.write(process.env.TOPOS_FAKE_WORKSPACES ?? '[]');",
      '} else {',
      '  appendFileSync(process.env.TOPOS_FAKE_RECORD, `${JSON.stringify(args)}\\n`);',
      "  process.exit(Number(process.env.TOPOS_FAKE_RUN_EXIT ?? '0'));",
      '}',
      '',
    ].join('\n'),
  );
  if (process.platform === 'win32') {
    writeFileSync(
      path.join(binDirectory, 'pnpm.cmd'),
      `@echo off\r\n"${process.execPath}" "%~dp0fake-pnpm.mjs" %*\r\n`,
    );
  } else {
    const executable = path.join(binDirectory, 'pnpm');
    writeFileSync(executable, `#!/usr/bin/env node\n${readFileSync(implementation, 'utf8')}`);
    chmodSync(executable, 0o755);
  }
  return {
    ...withoutGitRepositoryEnvironment(process.env),
    PATH: `${binDirectory}${path.delimiter}${process.env.PATH ?? ''}`,
    TOPOS_FAKE_RECORD: record,
    TOPOS_FAKE_WORKSPACES: JSON.stringify(workspaces),
  };
}

const workspaces: WorkspacePackage[] = [
  {
    name: '@topos/core',
    directory: 'packages/topos-core',
    runtimeDependencies: [],
    testDependencies: [],
    scripts: ['test', 'test:coverage'],
  },
  {
    name: '@topos/plugin-work',
    directory: 'packages/topos-plugin-work',
    runtimeDependencies: ['@topos/core'],
    testDependencies: [],
    scripts: ['test', 'test:coverage'],
  },
  {
    name: '@topos/host',
    directory: 'packages/topos-host',
    runtimeDependencies: ['@topos/core', '@topos/plugin-work'],
    testDependencies: [],
    scripts: ['test', 'test:coverage'],
  },
  {
    name: '@topos/app',
    directory: 'packages/topos-app',
    runtimeDependencies: ['@topos/core'],
    testDependencies: [],
    scripts: ['test', 'test:coverage'],
  },
  {
    name: '@topos/tools',
    directory: 'tools',
    runtimeDependencies: [],
    testDependencies: [],
    scripts: ['test'],
  },
  {
    name: 'eslint-plugin-topos',
    directory: 'tools/eslint-plugin-topos',
    runtimeDependencies: [],
    testDependencies: [],
    scripts: ['test'],
  },
];

describe('配置引用的识别', () => {
  test('import from、副作用 import、动态 import 与 require 都算引用', () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-config-refs-')));
    mkdirSync(path.join(root, 'packages/a'), { recursive: true });
    mkdirSync(path.join(root, 'packages/b'), { recursive: true });
    for (const name of ['one', 'two', 'three', 'four']) {
      writeFileSync(path.join(root, `packages/b/vitest.${name}.config.ts`), '');
    }
    writeFileSync(
      path.join(root, 'packages/a/vitest.config.ts'),
      [
        "import one from '../b/vitest.one.config.js';",
        "import '../b/vitest.two.config';",
        "const three = await import('../b/vitest.three.config.ts');",
        "const four = require('../b/vitest.four.config');",
      ].join('\n'),
    );
    expect(configDependenciesOf(root, 'packages/a')).toEqual([
      'packages/b/vitest.four.config.ts',
      'packages/b/vitest.one.config.ts',
      'packages/b/vitest.three.config.ts',
      'packages/b/vitest.two.config.ts',
    ]);
  });
});

describe('被其它包配置引用的配置文件', () => {
  const shared = workspaces.map((workspace) =>
    workspace.name === '@topos/app'
      ? { ...workspace, configDependencies: ['packages/topos-host/vitest.config.ts'] }
      : workspace,
  );

  test('被引用的 vitest 配置一改，引用方本包进入计划，其余反向依赖仍不进', () => {
    expect(affectedWorkspaceNames(['packages/topos-host/vitest.config.ts'], shared)).toEqual([
      '@topos/app',
      '@topos/host',
    ]);
  });

  test('引用是传递的，三级链与环都能收敛', () => {
    const chain = [
      { name: 'a', directory: 'packages/a', configDependencies: ['packages/b/tsconfig.json'] },
      { name: 'b', directory: 'packages/b', configDependencies: ['packages/c/tsconfig.json'] },
      { name: 'c', directory: 'packages/c', configDependencies: ['packages/a/tsconfig.json'] },
      { name: 'd', directory: 'packages/d', configDependencies: [] },
    ].map((workspace) => ({
      ...workspace,
      runtimeDependencies: [],
      testDependencies: [],
      scripts: [],
    }));
    expect(affectedWorkspaceNames(['packages/c/tsconfig.json'], chain)).toEqual(['a', 'b', 'c']);
    expect(workspacesReferencing(['packages/d/tsconfig.json'], chain)).toEqual([]);
  });

  test('没有引用方时 vitest 配置只触发本包', () => {
    expect(affectedWorkspaceNames(['packages/topos-host/vitest.config.ts'], workspaces)).toEqual([
      '@topos/host',
    ]);
  });

  test('真实仓库里 acceptance 引用 host 的 vitest 配置、ui 继承 app 的 tsconfig', () => {
    const real = loadWorkspacePackages(repoRoot);
    expect(affectedWorkspaceNames(['packages/topos-host/vitest.config.ts'], real)).toContain(
      '@topos/plugin-acceptance',
    );
    expect(affectedWorkspaceNames(['packages/topos-app/tsconfig.json'], real)).toContain(
      '@topos/ui',
    );
  });
});

describe('开发期配置文件的测试范围', () => {
  test('逐包判定 tsconfig.build.json 是否覆盖了 paths', () => {
    const byName = new Map(
      loadWorkspacePackages(repoRoot).map((workspace) => [workspace.name, workspace]),
    );
    for (const name of ['@topos/plugin-work', '@topos/host', '@topos/app']) {
      expect(byName.get(name)?.buildOverridesPaths).toBe(true);
    }
    for (const name of [
      '@topos/cli',
      '@topos/core',
      '@topos/doctor',
      '@topos/ui',
      '@topos/skills',
    ]) {
      expect(byName.get(name)?.buildOverridesPaths).toBe(false);
    }
  });

  const withBuildConfig = (
    buildOverridesPaths: boolean,
    tsconfigPathsOnly = true,
  ): WorkspacePackage[] =>
    workspaces.map((workspace) =>
      workspace.name === '@topos/plugin-work'
        ? { ...workspace, buildOverridesPaths, tsconfigPathsOnly }
        : workspace,
    );
  const base =
    '{ "compilerOptions": { "target": "ES2022", "paths": { "@core": ["a"], "@/*": ["b"] } } }';

  test('vitest 配置只触发本包，不扩散到反向依赖', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-plugin-work/vitest.config.ts'], workspaces),
    ).toEqual(['@topos/plugin-work']);
  });

  test('tsconfig.json 只改 paths（容许注释与尾逗号）：不扩散判据成立', () => {
    const after =
      '// 注释\n{ "compilerOptions": { "target": "ES2022", "paths": { "@/*": ["b"], }, }, }';
    expect(onlyPathsChanged(base, after)).toBe(true);
  });

  test('tsconfig.json 改了 target 等非 paths 键：按生产改动', () => {
    const after = base.replace('ES2022', 'ES2020');
    expect(onlyPathsChanged(base, after)).toBe(false);
  });

  test('tsconfig.json 改 paths 的同时还改了别的键：按生产改动', () => {
    const after = base.replace('ES2022', 'ES2020').replace('"@core": ["a"], ', '');
    expect(onlyPathsChanged(base, after)).toBe(false);
  });

  test.each(['include', 'exclude', 'files'])('tsconfig.json 改了 %s：按生产改动', (key) => {
    const before = `{ "${key}": ["a"], "compilerOptions": { "paths": { "@/*": ["b"] } } }`;
    const after = before.replace('["a"]', '["a", "c"]');
    expect(onlyPathsChanged(before, after)).toBe(false);
    expect(onlyPathsChanged(before, before.replace('"@/*"', '"@x/*"'))).toBe(true);
  });

  describe('推送流程取 base', () => {
    const file = 'packages/p/tsconfig.json';
    const tsconfig = (target: string, alias: string) =>
      JSON.stringify({ compilerOptions: { target, paths: { [alias]: ['x'] } } });
    const workspace = {
      name: 'p',
      directory: 'packages/p',
      runtimeDependencies: [],
      testDependencies: [],
      scripts: [],
      buildOverridesPaths: true,
    } satisfies WorkspacePackage;

    function makeRepo(withRemoteMain: boolean) {
      const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-tsconfig-base-')));
      runGit(dir, 'init', '-q', '-b', 'main');
      runGit(dir, 'config', 'user.email', 't@127.0.0.1');
      runGit(dir, 'config', 'user.name', 't');
      runGit(dir, 'config', 'commit.gpgsign', 'false');
      const commit = (content: string) => {
        mkdirSync(path.join(dir, 'packages/p'), { recursive: true });
        writeFileSync(path.join(dir, file), content);
        runGit(dir, 'add', '-A');
        runGit(dir, 'commit', '-q', '-m', 'c');
        return runGit(dir, 'rev-parse', 'HEAD');
      };
      const mainSha = commit(tsconfig('ES2022', '@a'));
      if (withRemoteMain) {
        runGit(dir, 'update-ref', 'refs/remotes/origin/main', mainSha);
      }
      return { dir, commit, mainSha };
    }
    const zero = '0'.repeat(40);
    const mark = (dir: string, update: { localSha: string; remoteSha: string }) =>
      withTsconfigPathsOnly(
        [file],
        [workspace],
        [{ localRef: 'refs/heads/f', remoteRef: 'refs/heads/f', ...update }],
        dir,
        'origin',
      )[0]?.tsconfigPathsOnly;

    test('新分支以远端默认分支的 merge-base 为基线', () => {
      const { dir, commit } = makeRepo(true);
      runGit(dir, 'checkout', '-q', '-b', 'f');
      const head = commit(tsconfig('ES2022', '@b'));
      expect(mark(dir, { localSha: head, remoteSha: zero })).toBe(true);
      const changed = commit(tsconfig('ES2020', '@b'));
      expect(mark(dir, { localSha: changed, remoteSha: zero })).toBe(false);
    });

    test('一次推多个提交时比较整段 base 到 head', () => {
      const { dir, commit, mainSha } = makeRepo(true);
      runGit(dir, 'checkout', '-q', '-b', 'f');
      commit(tsconfig('ES2022', '@b'));
      const second = commit(tsconfig('ES2022', '@c'));
      expect(mark(dir, { localSha: second, remoteSha: mainSha })).toBe(true);
      const third = commit(tsconfig('ES2020', '@c'));
      expect(mark(dir, { localSha: third, remoteSha: mainSha })).toBe(false);
    });

    test('推送里改了 include 时，经取 base 判成生产改动并扩散到反向依赖', () => {
      const { dir, commit, mainSha } = makeRepo(true);
      runGit(dir, 'checkout', '-q', '-b', 'f');
      const head = commit(
        JSON.stringify({
          include: ['src', 'extra'],
          compilerOptions: { target: 'ES2022', paths: { '@a': ['x'] } },
        }),
      );
      const dependent = {
        ...workspace,
        name: 'q',
        directory: 'packages/q',
        runtimeDependencies: ['p'],
        buildOverridesPaths: false,
      };
      const marked = withTsconfigPathsOnly(
        [file],
        [workspace, dependent],
        [
          {
            localRef: 'refs/heads/f',
            remoteRef: 'refs/heads/f',
            localSha: head,
            remoteSha: mainSha,
          },
        ],
        dir,
        'origin',
      );
      expect(marked[0]?.tsconfigPathsOnly).toBe(false);
      expect(affectedWorkspaceNames([file], marked)).toEqual(['p', 'q']);
    });

    test('找不到 base 时保守按生产改动处理', () => {
      const { dir, commit } = makeRepo(false);
      runGit(dir, 'checkout', '-q', '-b', 'f');
      const head = commit(tsconfig('ES2022', '@b'));
      expect(mark(dir, { localSha: head, remoteSha: zero })).toBe(false);
    });
  });

  test('tsconfig.json 解析失败或整文件新增删除：按生产改动', () => {
    expect(onlyPathsChanged(base, '{ "compilerOptions": ')).toBe(false);
    expect(onlyPathsChanged(null, base)).toBe(false);
    expect(onlyPathsChanged(base, null)).toBe(false);
  });

  test('未判定为仅改 paths 时，有 build 配置的包改 tsconfig.json 仍扩散', () => {
    expect(
      affectedWorkspaceNames(
        ['packages/topos-plugin-work/tsconfig.json'],
        withBuildConfig(true, false),
      ),
    ).toEqual(['@topos/host', '@topos/plugin-work']);
  });

  test('另有 tsconfig.build.json 且仅改 paths 时 tsconfig.json 只触发本包', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-plugin-work/tsconfig.json'], withBuildConfig(true)),
    ).toEqual(['@topos/plugin-work']);
  });

  test('构建直接用 tsconfig.json 的包，改它仍然扩散', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-plugin-work/tsconfig.json'], withBuildConfig(false)),
    ).toEqual(['@topos/host', '@topos/plugin-work']);
  });

  test('tsconfig.build.json 与 surface 构建配置仍然扩散', () => {
    for (const file of ['tsconfig.build.json', 'vite.surface.config.ts']) {
      expect(
        affectedWorkspaceNames([`packages/topos-plugin-work/${file}`], withBuildConfig(true)),
      ).toEqual(['@topos/host', '@topos/plugin-work']);
    }
  });
});

describe('推送涉及的测试范围', () => {
  test('产线改动包含所属包及其运行时反向依赖', () => {
    expect(affectedWorkspaceNames(['packages/topos-plugin-work/src/tree.ts'], workspaces)).toEqual([
      '@topos/host',
      '@topos/plugin-work',
    ]);
  });

  test('仅测试代码变化时不扩散到反向依赖', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-core/test/work/tree.test.ts'], workspaces),
    ).toEqual(['@topos/core']);
  });

  test('最长目录优先，工具插件不会误归到 tools 根包', () => {
    expect(affectedWorkspaceNames(['tools/eslint-plugin-topos/index.cjs'], workspaces)).toEqual([
      'eslint-plugin-topos',
    ]);
  });

  test('全局依赖清单变化时覆盖所有工作区', () => {
    expect(affectedWorkspaceNames(['pnpm-lock.yaml'], workspaces)).toEqual([
      '@topos/app',
      '@topos/core',
      '@topos/host',
      '@topos/plugin-work',
      '@topos/tools',
      'eslint-plugin-topos',
    ]);
  });

  test('单独修改 pre-push 入口会运行它自己的工具门禁用例', () => {
    const actual = repositoryWorkspaces();
    const files = ['.husky/pre-push'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(affected).toEqual(['@topos/tools']);
    expect(testPlansForChanges(files, affected, actual, true)).toEqual([
      {
        script: 'test:files',
        packages: ['@topos/tools'],
        tests: ['affected-tests.test.ts'],
      },
    ]);
  });

  test('任意目录下的工作区清单变化时覆盖所有工作区', () => {
    expect(affectedWorkspaceNames(['apps/new-app/package.json'], workspaces)).toEqual([
      '@topos/app',
      '@topos/core',
      '@topos/host',
      '@topos/plugin-work',
      '@topos/tools',
      'eslint-plugin-topos',
    ]);
  });

  test('已知工作区清单变化只覆盖该包及其反向依赖', () => {
    expect(affectedWorkspaceNames(['tools/package.json'], workspaces)).toEqual(['@topos/tools']);
    expect(affectedWorkspaceNames(['packages/topos-plugin-work/package.json'], workspaces)).toEqual(
      ['@topos/host', '@topos/plugin-work'],
    );
  });

  test('仓库文档变化不运行用例', () => {
    expect(
      affectedWorkspaceNames(['README.md', 'control/rules/git-workflow.md'], workspaces),
    ).toEqual([]);
  });

  test('包内说明文档变化不运行用例', () => {
    expect(affectedWorkspaceNames(['packages/topos-core/README.md'], workspaces)).toEqual([]);
  });

  test('包内任意位置的说明文档变化都不运行用例', () => {
    expect(
      affectedWorkspaceNames(
        ['packages/topos-core/docs/design.md', 'packages/topos-host/CHANGELOG.md'],
        workspaces,
      ),
    ).toEqual([]);
  });

  test('内置提示词正文变化只运行所属包，不扩散到运行时反向依赖', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-core/prompts/00-identity.md'], workspaces),
    ).toEqual(['@topos/core']);
  });

  test('构建指纹判据变化会运行两个消费方的增量构建用例', () => {
    const actual = repositoryWorkspaces();
    const files = ['tools/build-fingerprint.mjs'];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);

    expect(plans).toEqual(
      expect.arrayContaining([
        {
          script: 'test:audit',
          packages: ['topos-desktop'],
          tests: ['test/incremental-build.test.ts'],
        },
        {
          script: 'test:audit',
          packages: ['@topos/plugin-acceptance'],
          tests: ['test/prepare-trajectory-browser.test.ts'],
        },
      ]),
    );
  });

  test('内置资产正文变化只运行所属包与读它的那条跨包审计', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-experts/assets/content-creator/skills/humanizer/SKILL.md'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(affected).toEqual(['@topos/experts', '@topos/host']);
    expect(testPlansForChanges(files, affected, actual, true)).toEqual([
      { script: 'test:coverage', packages: ['@topos/experts'] },
      {
        script: 'test:audit',
        packages: ['@topos/host'],
        tests: ['test/prebuilt-expert-persona.test.ts'],
      },
    ]);
  });

  test('内置专家资产变化会运行界面与命令行读它的那两份审计', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-core/assets/experts/researcher.json'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/app'],
      tests: ['test/shared/lib/agent-identity.test.ts'],
    });
    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/cli'],
      tests: ['test/commands/asset.test.ts'],
    });
    expect(plans).not.toContainEqual(
      expect.objectContaining({ script: 'test:coverage', packages: ['@topos/app'] }),
    );
  });

  test('内置技能资产变化会运行命令行的技能清单审计', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-plugin-skill/assets/skills/research/SKILL.md'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/cli'],
      tests: ['test/commands/skill.test.ts'],
    });
    expect(plans).toContainEqual({
      script: 'test:coverage',
      packages: ['@topos/plugin-skill'],
    });
  });

  test('内置提示词正文仍运行所属包覆盖率', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-core/prompts/00-identity.md'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(withoutBoundaryAudit(testPlansForChanges(files, affected, actual, true))).toEqual([
      { script: 'test:coverage', packages: ['@topos/core'] },
    ]);
  });

  test('包被删除或改名时所有包都跑覆盖率棘轮', () => {
    const files = ['packages/removed/package.json'];
    const affected = affectedWorkspaceNames(files, workspaces);

    expect(testPlansForChanges(files, affected, workspaces, true)).toEqual([
      {
        script: 'test:coverage',
        packages: ['@topos/app', '@topos/core', '@topos/host', '@topos/plugin-work'],
      },
      { script: 'test', packages: ['@topos/tools', 'eslint-plugin-topos'] },
    ]);
  });

  test('测试夹具里的 Markdown 仍按测试文件处理', () => {
    expect(
      affectedWorkspaceNames(
        ['packages/topos-core/test/prompt/fixtures/sample-section.md'],
        workspaces,
      ),
    ).toEqual(['@topos/core']);
  });

  test('文档与产线源码同时变化时仍按产线改动扩散', () => {
    expect(
      affectedWorkspaceNames(
        ['packages/topos-core/prompts/00-identity.md', 'packages/topos-plugin-work/src/tree.ts'],
        workspaces,
      ),
    ).toEqual(['@topos/core', '@topos/host', '@topos/plugin-work']);
  });

  test('只因反向依赖被带入的包运行普通测试，直接改动的包保留覆盖率棘轮', () => {
    const files = ['packages/topos-core/src/index.ts'];
    const affected = affectedWorkspaceNames(files, workspaces);

    expect(testPlansForChanges(files, affected, workspaces, true)).toEqual([
      { script: 'test:coverage', packages: ['@topos/core'] },
      { script: 'test', packages: ['@topos/app', '@topos/host', '@topos/plugin-work'] },
    ]);
  });

  test('全局依赖清单变化时所有包都跑覆盖率棘轮', () => {
    const files = ['pnpm-lock.yaml'];
    const affected = affectedWorkspaceNames(files, workspaces);

    expect(testPlansForChanges(files, affected, workspaces, true)).toEqual([
      {
        script: 'test:coverage',
        packages: ['@topos/app', '@topos/core', '@topos/host', '@topos/plugin-work'],
      },
      { script: 'test', packages: ['@topos/tools', 'eslint-plugin-topos'] },
    ]);
  });

  test('Windows 原生门禁用全包类型检查与本次行为用例替代 POSIX 整包覆盖率', () => {
    const portableWorkspaces = workspaces.map((workspace) => ({
      ...workspace,
      scripts:
        workspace.name === 'eslint-plugin-topos'
          ? workspace.scripts
          : [...workspace.scripts, 'typecheck'],
    }));
    const files = [
      'pnpm-lock.yaml',
      'packages/topos-core/src/model/types.ts',
      'packages/topos-core/test/composition/model-channels.test.ts',
    ];
    const affected = affectedWorkspaceNames(files, portableWorkspaces);

    expect(nativeWindowsTestPlansForChanges(files, affected, portableWorkspaces, true)).toEqual([
      {
        script: 'typecheck',
        packages: [
          '@topos/app',
          '@topos/core',
          '@topos/host',
          '@topos/plugin-work',
          '@topos/tools',
        ],
      },
      { script: 'test', packages: ['eslint-plugin-topos'] },
      {
        script: 'test:files',
        packages: ['@topos/core'],
        tests: ['test/composition/model-channels.test.ts'],
      },
    ]);
  });

  test('Windows 原生门禁拒绝没有本次行为用例的产线包改动', () => {
    expect(() =>
      nativeWindowsTestPlansForChanges(
        ['packages/topos-core/src/new-runtime-path.ts'],
        ['@topos/core'],
        workspaces,
        true,
      ),
    ).toThrow('没有同行为用例');
  });

  test('团队协作界面改动在 Windows 登记实际渲染调用者', () => {
    expect(
      nativeWindowsTestPlansForChanges(
        ['packages/topos-plugin-team/src/surface/CollaborationPane.tsx'],
        ['@topos/plugin-team'],
        repositoryWorkspaces(),
      ),
    ).toContainEqual({
      script: 'test:files',
      packages: ['@topos/plugin-team'],
      tests: ['test/surface/collaboration-pane.test.tsx'],
    });
  });

  test('无法归属的工作区路径按包删除或重命名处理并保守全量', () => {
    expect(
      affectedWorkspaceNames(
        ['packages/removed/package.json', 'packages/removed/src/index.ts'],
        workspaces,
      ),
    ).toEqual([
      '@topos/app',
      '@topos/core',
      '@topos/host',
      '@topos/plugin-work',
      '@topos/tools',
      'eslint-plugin-topos',
    ]);
  });

  test('覆盖率与普通测试按脚本能力分开执行', () => {
    expect(
      testPlansFor(['@topos/core', '@topos/tools'], workspaces, ['@topos/core', '@topos/tools']),
    ).toEqual([
      { script: 'test:coverage', packages: ['@topos/core'] },
      { script: 'test', packages: ['@topos/tools'] },
    ]);
  });

  test('测试计划转换成 pnpm 的精确包过滤参数', () => {
    expect(pnpmArgsForPlan({ script: 'test:coverage', packages: ['@topos/core'] })).toEqual([
      '--recursive',
      '--filter',
      '@topos/core',
      'run',
      'test:coverage',
    ]);
  });

  test('Windows 长测试清单分批且保持全部文件与原顺序', () => {
    const tests = Array.from(
      { length: 300 },
      (_, index) => `test/features/conversation/very-long-component-path-${index}.test.tsx`,
    );
    const plan = { script: 'test:files' as const, packages: ['@topos/app'], tests };
    const batches = pnpmBatchesForPlan(plan, 'win32');
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flatMap((args) => args.slice(5))).toEqual(tests);
    expect(
      batches.every((args) => args.map((arg) => JSON.stringify(arg)).join(' ').length < 6000),
    ).toBe(true);
    expect(pnpmBatchesForPlan(plan, 'linux')).toEqual([pnpmArgsForPlan(plan)]);
  });

  test('Windows 实际执行所有测试批次，任一批失败不继续后续批次', () => {
    const tests = Array.from(
      { length: 300 },
      (_, index) => `test/features/long-component-path/${index}-regression-behavior.test.tsx`,
    );
    const plan = { script: 'test:files' as const, packages: ['@topos/app'], tests };
    const called: string[][] = [];
    runPlan(
      plan,
      'workspace',
      (_root, args) => {
        called.push(args);
        return { status: 0 };
      },
      'win32',
    );
    expect(called.flatMap((args) => args.slice(5))).toEqual(tests);
    let attempts = 0;
    expect(() =>
      runPlan(plan, 'workspace', () => ({ status: ++attempts === 2 ? 1 : 0 }), 'win32'),
    ).toThrow();
    expect(attempts).toBe(2);
  });

  test.each(['tools/affected-test-targets.mjs', 'tools/app-management-test-targets.mjs'])(
    '测试登记表 %s 单独修改时仍运行登记表的行为回归',
    (file) => {
      const actual = repositoryWorkspaces();
      const files = [file];
      const affected = affectedWorkspaceNames(files, actual);
      expect(nativeWindowsTestPlansForChanges(files, affected, actual)).toContainEqual({
        script: 'test:files',
        packages: ['@topos/tools'],
        tests: ['affected-tests.test.ts'],
      });
    },
  );

  test('会话视图组合层改动运行组件与模块边界回归', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/src/app/composition/ConversationViews.tsx'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:files',
      packages: ['@topos/app'],
      tests: [
        'test/app/composition/conversation-views.test.tsx',
        'test/package/module-boundaries.test.ts',
      ],
    });
    expect(longCoverageScopeProblem(files, actual)).toBeNull();
    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:coverage', packages: ['@topos/app'] }),
      ]),
    );
  });

  test('文件栏分栏变化运行组件、接线和真实浏览器布局用例', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-app/src/features/workspaces/ui/WorkspaceFileBrowser.tsx',
      'packages/topos-app/src/features/workspaces/ui/workspace-file-browser.module.css',
    ];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:files',
      packages: ['@topos/app'],
      tests: [
        'test/app/composition/workspace-file-browser-wire.test.tsx',
        'test/features/workspaces/ui/workspace-file-browser.test.tsx',
        'test/package/module-boundaries.test.ts',
      ],
    });
    expect(plans).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: ['test/features/workspaces/ui/workspace-file-browser.browser.test.ts'],
    });
    expect(longCoverageScopeProblem(files, actual)).toBeNull();
  });

  test('插件界面承载器变化必须运行浮层高度、主题提交与背景回归', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-app/src/app/routing/PluginSurfaceHost.tsx',
      'packages/topos-app/src/app/routing/plugin-surface-host.module.css',
    ];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);

    expect(plans).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: [
        'test/integration/composer-popover.browser.test.ts',
        'test/integration/plugin-appearance-iframe.browser.test.ts',
        'test/integration/plugin-loading-preview.browser.test.ts',
        'test/integration/plugin-route-themes.browser.test.ts',
      ],
    });
  });

  test('工具条浮层夹具变化将应用验证限定在消费它的浏览器用例', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/test/composer-popover-surface.html'];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);

    expect(plans.filter((plan) => plan.packages.includes('@topos/app'))).toEqual([
      {
        script: 'test:browser',
        packages: ['@topos/app'],
        tests: ['test/integration/composer-popover.browser.test.ts'],
      },
    ]);
  });

  test('插件路由宿主样式变化必须运行真实工作区高度回归', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/src/app/routing/plugin-surface-host.module.css'];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);
    const browserPlan = plans.find(
      (plan) => plan.script === 'test:browser' && plan.packages.includes('@topos/app'),
    );

    expect(browserPlan?.tests).toContain('test/integration/plugin-loading-preview.browser.test.ts');
  });

  test('插件路由预览变化必须运行图片主题回归', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/test/plugin-route-cache-preview.tsx'];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);

    expect(plans).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: [
        'test/integration/plugin-loading-preview.browser.test.ts',
        'test/integration/plugin-route-themes.browser.test.ts',
      ],
    });
  });

  test.each([
    'packages/topos-app/src/features/conversation/ui/composer/app-composer.module.css',
    'packages/topos-app/src/shared/theme/tokens.css',
  ])('输入坞材质依赖 %s 时运行真浏览器图片主题回归', (file) => {
    const actual = repositoryWorkspaces();
    const files = [file];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);
    const browserPlan = plans.find(
      (plan) => plan.script === 'test:browser' && plan.packages.includes('@topos/app'),
    );
    expect(browserPlan?.tests).toContain('test/integration/composer-wallpaper.browser.test.ts');
  });

  test('外观预览夹具变化必须运行 iframe 主题回归', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/test/plugin-appearance-preview.tsx'];
    const plans = testPlansForChanges(files, affectedWorkspaceNames(files, actual), actual, true);

    expect(plans).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: ['test/integration/plugin-appearance-iframe.browser.test.ts'],
    });
  });

  test('删除控件变化只运行三份删除行为用例，不跑界面整包覆盖率', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-app/src/shared/ui/RemoveControl.tsx',
      'packages/topos-app/src/shared/ui/remove-control.module.css',
    ];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:files',
      packages: ['@topos/app'],
      tests: [
        'test/integration/asset-remove.test.tsx',
        'test/integration/summon-catalog-pane.test.tsx',
        'test/package/module-boundaries.test.ts',
      ].sort(),
    });
    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:coverage', packages: ['@topos/app'] }),
      ]),
    );
  });

  test('MCP 插件页变化只运行已登记的界面行为用例，不跑界面整包覆盖率', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-app/src/app/composition/AppPanes.tsx',
      'packages/topos-app/src/app/composition/AppSettings.tsx',
      'packages/topos-app/src/app/shell/AppShell.tsx',
      'packages/topos-app/src/features/mcp/ui/mcp-center.module.css',
      'packages/topos-app/src/features/mcp/data/mcp-commands.ts',
      'packages/topos-app/src/features/mcp/model/mcp-editor-validation.ts',
      'packages/topos-app/src/features/mcp/ui/mcp-secret-editor.tsx',
      'packages/topos-app/src/features/mcp/ui/McpCenter.tsx',
      'packages/topos-app/src/features/mcp/ui/McpEditor.tsx',
      'packages/topos-app/src/features/mcp/ui/McpImporter.tsx',
      'packages/topos-app/src/features/mcp/ui/McpServerCard.tsx',
      'packages/topos-app/src/features/mcp/ui/McpServerDetail.tsx',
      'packages/topos-app/src/app/composition/settings-panel.ts',
      'packages/topos-app/src/features/mcp/data/mcp-port.ts',
    ];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:files',
      packages: ['@topos/app'],
      tests: [
        // `AppShell` 那一格新登记的：产物快捷键的取件规则接在它的 `onArtifacts` 里。
        'test/integration/app-shortcuts-wire.test.tsx',
        'test/integration/app.behavior.test.tsx',
        'test/features/mcp/ui/mcp-center.test.ts',
        'test/features/mcp/data/mcp-commands.test.ts',
        'test/features/mcp/model/mcp-editor-validation.test.ts',
        'test/integration/mcp-plugin-placement.test.tsx',
        'test/features/mcp/model/mcp-secret-editor.test.ts',
        'test/features/mcp/ui/mcp-settings.test.tsx',
        'test/integration/mcp-setup-answer.test.tsx',
        'test/integration/settings-frame.test.tsx',
        'test/integration/use-mcp.test.tsx',
        'test/package/module-boundaries.test.ts',
      ].sort(),
    });
    expect(longCoverageScopeProblem(files, actual)).toBeNull();
    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:coverage', packages: ['@topos/app'] }),
      ]),
    );
  });

  test('产物集成用例改动仍安排无需构建的桌面回归', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-desktop/test/sidecar-bundle.test.ts'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(withoutBoundaryAudit(testPlansForChanges(files, affected, actual, true))).toEqual([
      { script: 'test:desktop', packages: ['topos-desktop'] },
    ]);
  });

  test('界面包现存的行为用例运行自身与边界验收', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/test/shared/lib/brand-name.test.ts'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(withoutBoundaryAudit(testPlansForChanges(files, affected, actual, true))).toEqual([
      {
        script: 'test:files',
        packages: ['@topos/app'],
        tests: ['test/shared/lib/brand-name.test.ts'].sort(),
      },
    ]);
  });

  test('共享测试辅助文件不冒充可执行用例', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/test/setup.ts'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(withoutBoundaryAudit(testPlansForChanges(files, affected, actual, true))).toEqual([
      { script: 'test:coverage', packages: ['@topos/app'] },
      { script: 'test:browser', packages: ['@topos/app'] },
    ]);
    expect(longCoverageScopeProblem(files, actual)).toBeNull();
  });

  test('删除未登记的测试文件时回退所属包脚本，不执行不存在的路径', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/test/removed.test.tsx'];
    const affected = affectedWorkspaceNames(files, actual);

    expect(withoutBoundaryAudit(testPlansForChanges(files, affected, actual, true))).toEqual([
      { script: 'test:coverage', packages: ['@topos/app'] },
      { script: 'test:browser', packages: ['@topos/app'] },
    ]);
  });

  test('删除显式登记的测试文件时也回退所属包脚本', () => {
    const missingRoot = mkdtempSync(path.join(tmpdir(), 'topos-missing-targeted-test-'));
    try {
      const actual = repositoryWorkspaces().map((workspace) =>
        workspace.name === '@topos/tools'
          ? { ...workspace, absoluteDirectory: missingRoot }
          : workspace,
      );
      const files = ['tools/affected-tests.test.ts'];
      const affected = affectedWorkspaceNames(files, actual);

      expect(testPlansForChanges(files, affected, actual, true)).toEqual([
        { script: 'test', packages: ['@topos/tools'] },
      ]);
    } finally {
      rmSync(missingRoot, { recursive: true, force: true });
    }
  });

  test('包根目录的测试文件也不会扩散到运行时反向依赖', () => {
    const withToolsConsumer = workspaces.map((workspace) =>
      workspace.name === '@topos/host'
        ? { ...workspace, runtimeDependencies: [...workspace.runtimeDependencies, '@topos/tools'] }
        : workspace,
    );

    expect(affectedWorkspaceNames(['tools/affected-tests.test.ts'], withToolsConsumer)).toEqual([
      '@topos/tools',
    ]);
  });

  test('受影响测试选择器只运行自己的行为用例', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'tools/affected-push-git.mjs',
      'tools/affected-tests.d.mts',
      'tools/affected-tests.mjs',
      'tools/affected-tests.test.ts',
    ];
    const affected = affectedWorkspaceNames(files, actual);

    expect(testPlansForChanges(files, affected, actual, true)).toEqual([
      {
        script: 'test:files',
        packages: ['@topos/tools'],
        tests: ['affected-tests.test.ts'].sort(),
      },
    ]);
  });

  test.each([
    '.agents/skills/systematic-debugging/SKILL.md',
    '.claude/skills/systematic-debugging/SKILL.md',
    '.cursor/skills/systematic-debugging/SKILL.md',
    '.cursor/rules/systematic-debugging.mdc',
  ])('项目 skill 路径 %s 变化时只运行组织契约用例', (file) => {
    const actual = repositoryWorkspaces();
    const files = [file];
    const affected = affectedWorkspaceNames(files, actual);

    expect(affected).toEqual(['@topos/tools']);
    expect(testPlansForChanges(files, affected, actual, true)).toEqual([
      {
        script: 'test:files',
        packages: ['@topos/tools'],
        tests: ['project-skills.test.ts'].sort(),
      },
    ]);
  });

  test('专项文件与未登记配置同时变化时回退到所属包全量', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-app/src/shared/ui/RemoveControl.tsx',
      'packages/topos-app/vitest.config.ts',
    ];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({ script: 'test:coverage', packages: ['@topos/app'] });
    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:files', packages: ['@topos/app'] }),
      ]),
    );
  });

  /*
   * **样本必须是一个此刻真的没分类的文件，而这条用例本身说不出这一点。**
   *
   * 它原本拿 `App.tsx` 当未分类样本、`RemoveControl.tsx` 当陪衬，而两者后来都被分类了
   * （`RemoveControl.tsx` 早就是 `TARGETED_TESTS_BY_FILE` 的键，`App.tsx` 进了
   * `INTENTIONAL_FULL_COVERAGE_FILES`——51 份用例直接 import 它，属骨架级）。于是
   * `longCoverageScopeProblem` 回 `null`，断言炸在「null 不能用 toContain」上——**一句
   * 看不出根因的报错**。
   *
   * main 上换成了 `EmptyState.tsx`，这里换成 `AgentIcon.tsx`，两者都行。
   *
   * 现在三头都钉，**而且顺序是有讲究的**：先断「有报告」，再断内容。样本一旦被登记，
   * `longCoverageScopeProblem` 回的是 `null`，而 `expect(null).toContain(...)` 抛的是
   * 「null 不能用于这个断言」——**一句看不出根因的话**。把 `not.toBeNull()` 放在前面，
   * 失败消息才直接指向「样本已被分类，换一个未登记的」。
   */
  test('未分类的界面文件会在长门禁启动前给出具体范围错误', () => {
    const actual = repositoryWorkspaces();

    const problem = longCoverageScopeProblem(
      [
        'packages/topos-app/src/features/unregistered/Panel.tsx',
        'packages/topos-app/src/shared/ui/RemoveControl.tsx',
      ],
      actual,
    );

    // 样本被登记之后这一条先红，消息说得出根因；下面两条才有意义。
    expect(problem).not.toBeNull();
    expect(problem).toContain('packages/topos-app/src/features/unregistered/Panel.tsx');
    expect(problem).not.toContain('packages/topos-app/src/shared/ui/RemoveControl.tsx');
  });

  test('转录与任务侧栏属于高耦合界面文件，显式运行完整覆盖率', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-app/src/app/shell/AppSidebar.tsx',
      'packages/topos-app/src/shared/ui/sidebar.module.css',
      'packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx',
      'packages/topos-app/src/features/conversation/ui/transcript/app-transcript.module.css',
    ];
    const affected = affectedWorkspaceNames(files, actual);

    expect(longCoverageScopeProblem(files, actual)).toBeNull();
    expect(testPlansForChanges(files, affected, actual, true)).toContainEqual({
      script: 'test:coverage',
      packages: ['@topos/app'],
    });
  });

  test('全局依赖变化本来就要求完整回归，不误报范围遗漏', () => {
    expect(longCoverageScopeProblem(['pnpm-lock.yaml'], repositoryWorkspaces())).toBeNull();
  });

  test('精确测试计划转换成包内 Vitest 文件参数', () => {
    expect(
      pnpmArgsForPlan({
        script: 'test:files',
        packages: ['@topos/app'],
        tests: ['test/integration/asset-remove.test.tsx'],
      }),
    ).toEqual([
      '--filter',
      '@topos/app',
      'exec',
      'vitest',
      'run',
      'test/integration/asset-remove.test.tsx',
    ]);
  });

  test('仅因跨包源码扫描被带入的包只运行对应审计，不误跑整包平台用例', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/src/app/App.tsx'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/core'],
      tests: [
        'test/session/model-visible.test.ts',
        'test/package/command-tool-vocabulary.test.ts',
        'test/package/windows-hide.test.ts',
      ],
    });
    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/doctor'],
      tests: ['test/package/single-sandbox-probe.test.ts'],
    });
    expect(plans).not.toContainEqual(
      expect.objectContaining({ script: 'test:coverage', packages: ['@topos/core'] }),
    );
    expect(plans).not.toContainEqual(
      expect.objectContaining({ script: 'test:coverage', packages: ['@topos/doctor'] }),
    );
  });

  test('源码审计计划转换成包内的精确 Vitest 文件参数', () => {
    expect(
      pnpmArgsForPlan({
        script: 'test:audit',
        packages: ['@topos/doctor'],
        tests: ['test/package/single-sandbox-probe.test.ts'],
      }),
    ).toEqual([
      '--filter',
      '@topos/doctor',
      'exec',
      'vitest',
      'run',
      'test/package/single-sandbox-probe.test.ts',
    ]);
  });

  test('对话附件改动只选择定向行为用例和边界审计', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'app/composition/AppWorkspace.tsx',
      'app/composition/ConversationWorkspace.tsx',
      'app/composition/use-workspace-file-column.ts',
      'app/composition/workspace-attachment-preview.ts',
      'features/conversation/index.ts',
      'features/conversation/model/attachments/attachment-text.ts',
      'features/conversation/ui/attachments/AttachmentCards.tsx',
      'features/conversation/ui/attachments/attachment-cards.module.css',
      'features/conversation/ui/attachments/attachment-preview.ts',
      'features/conversation/ui/composer/AppComposer.tsx',
      'features/conversation/ui/composer/ComposerEditor.tsx',
      'features/conversation/ui/composer/composer-history.ts',
      'features/conversation/ui/transcript/UserMessage.tsx',
      'features/workspaces/data/workspace-browser-commands.ts',
      'features/workspaces/model/workspace-browser.ts',
    ].map((file) => `packages/topos-app/src/${file}`);
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, false);

    expect(longCoverageScopeProblem(files, actual)).toBeNull();
    expect(plans.every((plan) => plan.tests?.length)).toBe(true);
    const missing = plans.flatMap(({ packages, tests }) => {
      const workspace = actual.find(({ name }) => name === packages[0])!;
      return (tests ?? []).filter(
        (file) => !existsSync(path.join(repoRoot, workspace.directory, file)),
      );
    });
    expect(missing).toEqual([]);
    expect(plans).toContainEqual({
      script: 'test:browser',
      packages: ['@topos/app'],
      tests: expect.arrayContaining([
        'test/integration/composer-upload-height.browser.test.ts',
        'test/integration/rich-content.browser.test.ts',
      ]),
    });
    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/plugin-acceptance'],
      tests: ['test/package'],
    });
  });

  test('单独改动输入框或布局时保留可运行的定向用例', () => {
    const actual = repositoryWorkspaces();
    const planFor = (file: string) => {
      const files = [`packages/topos-app/src/${file}`];
      const affected = affectedWorkspaceNames(files, actual);
      return testPlansForChanges(files, affected, actual, false).find(
        ({ script, packages }) => script === 'test:files' && packages.includes('@topos/app'),
      )?.tests;
    };

    expect(planFor('features/conversation/ui/composer/AppComposer.tsx')).toContain(
      'test/integration/composer-input-history-wire.test.tsx',
    );
    const layoutTests = planFor('shared/ui/layout.module.css');
    expect(layoutTests).toContain('test/integration/library-preview-overflow.test.ts');
    expect(
      layoutTests?.filter((file) => !existsSync(path.join(repoRoot, 'packages/topos-app', file))),
    ).toEqual([]);
  });

  test('Windows 界面改动只选择类型检查和行为用例', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/src/features/conversation/ui/composer/ComposerAttach.tsx'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = nativeWindowsTestPlansForChanges(files, affected, actual);

    expect(new Set(plans.map(({ script }) => script))).toEqual(
      new Set(['typecheck', 'test:files', 'test:browser']),
    );
  });

  test.each([
    'packages/topos-app/src/shared/lib/brand.ts',
    'packages/topos-app/src/platform/host/host-endpoint.ts',
    'packages/topos-app/vite-plugin-host.ts',
  ])('界面源码变化会运行桌面的两份跨包契约审计：%s', (file) => {
    const actual = repositoryWorkspaces();
    const affected = affectedWorkspaceNames([file], actual);

    expect(testPlansForChanges([file], affected, actual, true)).toContainEqual({
      script: 'test:audit',
      packages: ['topos-desktop'],
      tests: ['test/brand-name.test.ts', 'test/page-credentials.test.ts'],
    });
  });

  test('界面包也只为宿主源码变化运行自己的跨包审计', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-host/src/session-table.ts'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).toContainEqual({
      script: 'test:audit',
      packages: ['@topos/app'],
      tests: [
        'test/shared/lib/tool-labels.test.ts',
        'test/shared/lib/plugin-display-vocabulary.test.ts',
        'test/integration/user-stop-reason-single-source.test.ts',
        'test/integration/vite-plugin-host.test.ts',
      ],
    });
    expect(plans).not.toContainEqual(
      expect.objectContaining({ script: 'test:coverage', packages: ['@topos/app'] }),
    );
  });

  test('运行时反向依赖与源码审计重叠时仍优先运行完整测试', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-core/src/session/types.ts'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(
      plans.some((plan) => plan.script === 'test' && plan.packages.includes('@topos/app')),
    ).toBe(true);
    expect(plans).not.toContainEqual(
      expect.objectContaining({ script: 'test:audit', packages: ['@topos/app'] }),
    );
  });

  test('专项包同时是其他产线包的反向依赖时仍运行完整测试', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-core/src/session/types.ts',
      'packages/topos-app/src/shared/ui/RemoveControl.tsx',
    ];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(
      plans.some((plan) => plan.script === 'test:coverage' && plan.packages.includes('@topos/app')),
    ).toBe(true);
    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:files', packages: ['@topos/app'] }),
      ]),
    );
  });

  test('产线包变化会运行通过开发依赖导入它的跨包集成测试', () => {
    const actual = repositoryWorkspaces();

    // 样本：验收包只经 devDependencies 引用技能插件（它没有任何生产依赖），
    // 因此技能插件变化能扩散到验收包，只可能来自开发依赖这条边。
    expect(affectedWorkspaceNames(['packages/topos-plugin-skill/src/tool.ts'], actual)).toContain(
      '@topos/plugin-acceptance',
    );
  });

  test('新增插件与发行清单变化会定向运行插件边界验收', () => {
    const workspaces = [
      ...repositoryWorkspaces(),
      {
        name: '@topos/plugin-review-probe',
        directory: 'packages/topos-plugin-review-probe',
        isPlugin: true,
        runtimeDependencies: [],
        testDependencies: [],
        sourceAuditDependencies: [],
        scripts: ['test'],
        configDependencies: [],
        buildOverridesPaths: false,
      },
    ];
    for (const files of [
      [
        'packages/topos-plugin-review-probe/package.json',
        'packages/topos-plugin-review-probe/src/index.ts',
      ],
      ['distribution/topos-plugin-bundles.json'],
      ['packages/topos-app/test/plugin-probe.test.ts'],
      ['packages/topos-app/README.md'],
      ['packages/topos-app/vite-plugin-host.ts'],
      ['packages/topos-app/vite.config.ts'],
      ['packages/topos-desktop/src-tauri/capabilities/default.json'],
    ]) {
      const affected = affectedWorkspaceNames(files, workspaces);
      expect(affected).toContain('@topos/plugin-acceptance');
      const plans = testPlansForChanges(files, affected, workspaces, true);
      const acceptance = plans.find((plan) => plan.packages.includes('@topos/plugin-acceptance'));
      if (files[0]?.startsWith('packages/topos-app/vite')) {
        expect(acceptance?.script).toBe('test');
        continue;
      }
      expect(acceptance).toEqual({
        script: 'test:audit',
        packages: ['@topos/plugin-acceptance'],
        tests: ['test/package'],
      });
    }
  });

  test('Windows 推送计划也执行插件边界验收', () => {
    const workspaces = repositoryWorkspaces();
    for (const files of [
      ['distribution/topos-plugin-bundles.json'],
      ['packages/topos-app/README.md'],
    ]) {
      const affected = affectedWorkspaceNames(files, workspaces);
      expect(nativeWindowsTestPlansForChanges(files, affected, workspaces)).toContainEqual({
        script: 'test:files',
        packages: ['@topos/plugin-acceptance'],
        tests: ['test/package'],
      });
    }

    const newPlugin = {
      name: '@topos/plugin-review-probe',
      directory: 'packages/topos-plugin-review-probe',
      isPlugin: true,
      runtimeDependencies: [],
      testDependencies: [],
      sourceAuditDependencies: [],
      scripts: ['test', 'typecheck'],
      configDependencies: [],
      buildOverridesPaths: false,
    };
    const withNewPlugin = [...workspaces, newPlugin];
    const files = [
      'packages/topos-plugin-review-probe/package.json',
      'packages/topos-plugin-review-probe/src/index.ts',
      'packages/topos-plugin-review-probe/test/index.test.ts',
    ];
    const affected = affectedWorkspaceNames(files, withNewPlugin);
    const plans = nativeWindowsTestPlansForChanges(files, affected, withNewPlugin);
    expect(plans).toContainEqual({
      script: 'test:files',
      packages: ['@topos/plugin-review-probe'],
      tests: ['test/index.test.ts'],
    });
    expect(plans).toContainEqual({
      script: 'test:files',
      packages: ['@topos/plugin-acceptance'],
      tests: ['test/package'],
    });
  });

  test('仅提供 lint 规则的开发依赖不会扩散运行时测试', () => {
    const actual = repositoryWorkspaces();

    expect(affectedWorkspaceNames(['tools/eslint-plugin-topos/index.cjs'], actual)).toEqual([
      'eslint-plugin-topos',
    ]);
  });

  test('插件源码变化会运行直接读盘扫描插件源码的跨包审计测试', () => {
    const actual = repositoryWorkspaces();
    const affected = affectedWorkspaceNames(['packages/topos-plugin-skill/src/tool.ts'], actual);

    expect(affected).toEqual(
      expect.arrayContaining(['@topos/app', '@topos/core', '@topos/doctor']),
    );
  });

  test('界面源码变化不会扩散到桌面原生与 sidecar 完整回归', () => {
    const actual = repositoryWorkspaces();
    const files = ['packages/topos-app/src/app/App.tsx'];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:desktop', packages: ['topos-desktop'] }),
      ]),
    );
  });

  test('host 源码变化仍将桌面宿主纳入回归范围', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-host/src/session-table.ts'], repositoryWorkspaces()),
    ).toContain('topos-desktop');
  });

  test('host 源码变化会运行直接读取 host 源码的界面审计测试', () => {
    expect(
      affectedWorkspaceNames(['packages/topos-host/src/session-table.ts'], repositoryWorkspaces()),
    ).toContain('@topos/app');
  });

  test('CLI 源码变化会运行直接读取 CLI 源码的界面审计测试', () => {
    expect(
      affectedWorkspaceNames(
        ['packages/topos-cli/src/commands/plugin-trust.ts'],
        repositoryWorkspaces(),
      ),
    ).toContain('@topos/app');
  });

  test('无 scope 的桌面源码变化仍会运行按 packages 源码树扫描的审计测试', () => {
    const affected = affectedWorkspaceNames(
      ['packages/topos-desktop/src/invoke-allowlist.ts'],
      repositoryWorkspaces(),
    );

    expect(affected).toEqual(expect.arrayContaining(['@topos/core', '@topos/doctor']));
  });

  test('桌面打包入口变化仍运行桌面包测试', () => {
    const affected = affectedWorkspaceNames(
      [
        'packages/topos-desktop/package.json',
        'packages/topos-desktop/scripts/package-portable.mjs',
        'packages/topos-desktop/scripts/portable-cache.mjs',
        'packages/topos-desktop/test/package-portable.test.ts',
      ],
      repositoryWorkspaces(),
    );

    expect(affected.filter((name) => name !== '@topos/plugin-acceptance')).toEqual([
      'topos-desktop',
    ]);
  });

  test('免安装打包文件使用定向测试入口', () => {
    const files = [
      'packages/topos-desktop/package.json',
      'packages/topos-desktop/scripts/package-portable.mjs',
      'packages/topos-desktop/scripts/portable-cache.mjs',
      'packages/topos-desktop/scripts/portable-package.mjs',
      'packages/topos-desktop/test/package-portable.test.ts',
    ];

    expect(
      testPlansForChanges(files, ['@topos/tools', 'topos-desktop'], repositoryWorkspaces(), true),
    ).toEqual([
      { script: 'test', packages: ['@topos/tools'] },
      { script: 'test:portable', packages: ['topos-desktop'] },
    ]);
  });

  test('桌面其他文件或清单其他字段变化走无需构建的测试', () => {
    const actual = repositoryWorkspaces();

    expect(
      testPlansForChanges(
        ['packages/topos-desktop/src/invoke-allowlist.ts'],
        ['topos-desktop'],
        actual,
        true,
      ),
    ).toEqual([{ script: 'test:desktop', packages: ['topos-desktop'] }]);
    expect(
      testPlansForChanges(
        [
          'packages/topos-desktop/package.json',
          'packages/topos-desktop/scripts/package-portable.mjs',
        ],
        ['topos-desktop'],
        actual,
        false,
      ),
    ).toEqual([{ script: 'test:desktop', packages: ['topos-desktop'] }]);
  });

  test('免安装脚本与界面源码同时变化时仍只运行桌面免安装专项', () => {
    const actual = repositoryWorkspaces();
    const files = [
      'packages/topos-desktop/scripts/portable-package.mjs',
      'packages/topos-app/src/app/App.tsx',
    ];
    const affected = affectedWorkspaceNames(files, actual);
    const plans = testPlansForChanges(files, affected, actual, true);

    expect(plans).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ script: 'test:desktop', packages: ['topos-desktop'] }),
      ]),
    );
    expect(plans).toContainEqual({ script: 'test:portable', packages: ['topos-desktop'] });
  });

  test('桌面清单只有免安装入口变化时才属于定向范围', () => {
    const before = JSON.stringify({
      name: 'topos-desktop',
      scripts: { test: 'vitest run' },
      devDependencies: { vitest: '1.0.0' },
    });
    const portableOnly = JSON.stringify({
      name: 'topos-desktop',
      scripts: {
        test: 'vitest run',
        'package:portable': 'node scripts/package-portable.mjs',
        'test:portable': 'vitest run test/package-portable.test.ts',
      },
      devDependencies: { vitest: '1.0.0' },
    });
    const dependencyChanged = JSON.stringify({
      name: 'topos-desktop',
      scripts: {
        test: 'vitest run',
        'package:portable': 'node scripts/package-portable.mjs',
        'test:portable': 'vitest run test/package-portable.test.ts',
      },
      devDependencies: { vitest: '2.0.0' },
    });

    expect(onlyPortableManifestScriptsChanged(before, portableOnly)).toBe(true);
    expect(onlyPortableManifestScriptsChanged(before, dependencyChanged)).toBe(false);
  });

  test('工作区枚举服从 pnpm-workspace.yaml 而不是硬编码目录', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-workspaces-'));
    try {
      mkdirSync(path.join(directory, 'apps/new-app'), { recursive: true });
      writeFileSync(
        path.join(directory, 'package.json'),
        `${JSON.stringify({ name: 'root', private: true })}\n`,
      );
      writeFileSync(path.join(directory, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n");
      writeFileSync(
        path.join(directory, 'apps/new-app/package.json'),
        `${JSON.stringify({ name: 'new-app', scripts: { test: 'vitest run' } })}\n`,
      );

      expect(loadWorkspacePackages(directory).map(({ directory: at }) => at)).toEqual([
        'apps/new-app',
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('pre-push 输入', () => {
  test('在临时仓库运行 Git 时不继承当前 hook 的仓库指针', () => {
    /*
     * **realpath 之后再用**：macOS 上 `os.tmpdir()` 给的是 `/var/folders/...`，而它是
     * `/private/var/folders/...` 的软链；Git 的 `rev-parse --show-toplevel` 报的是解开
     * 之后那一个。不在这里解开，下面那条断言比的就是同一个目录的两种写法，红的原因与
     * 它要守的性质（不继承 hook 的仓库指针）毫无关系。
     */
    const decoy = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-git-env-decoy-')));
    const target = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-git-env-target-')));
    const binDirectory = mkdtempSync(path.join(tmpdir(), 'topos-git-env-bin-'));
    const names = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'] as const;
    const previous = new Map(names.map((name) => [name, process.env[name]]));
    try {
      process.env.GIT_DIR = path.join(decoy, '.git');
      process.env.GIT_WORK_TREE = decoy;
      process.env.GIT_INDEX_FILE = path.join(decoy, '.git', 'index');
      const childEnvironment = fakePnpmEnvironment(binDirectory, []);
      for (const name of names) {
        expect(childEnvironment[name]).toBeUndefined();
      }
      runGit(decoy, 'init', '--quiet', '--initial-branch=main');

      runGit(target, 'init', '--quiet', '--initial-branch=main');
      runGit(target, 'config', 'user.name', 'Topos Test');
      runGit(target, 'config', 'user.email', 'tester@localhost');
      runGit(target, 'config', 'core.autocrlf', 'false');
      writeFileSync(path.join(target, 'old.ts'), 'export {};\n');
      runGit(target, 'add', '.');
      runGit(target, 'commit', '--quiet', '-m', '初始提交');
      const before = runGit(target, 'rev-parse', 'HEAD');
      writeFileSync(path.join(target, 'new.ts'), 'export {};\n');
      runGit(target, 'add', '.');
      runGit(target, 'commit', '--quiet', '-m', '新增文件');
      const after = runGit(target, 'rev-parse', 'HEAD');

      expect(path.resolve(runGit(target, 'rev-parse', '--show-toplevel'))).toBe(
        path.resolve(target),
      );
      expect(
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/main',
              localSha: after,
              remoteRef: 'refs/heads/main',
              remoteSha: before,
            },
          ],
          target,
          'origin',
        ),
      ).toEqual(['new.ts']);
    } finally {
      for (const name of names) {
        const value = previous.get(name);
        if (value === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = value;
        }
      }
      rmSync(decoy, { recursive: true, force: true });
      rmSync(target, { recursive: true, force: true });
      rmSync(binDirectory, { recursive: true, force: true });
    }
  });

  /*
   * 原生 Windows 上 husky 借 Git for Windows 自带的 sh 运行钩子，那套环境不在用例可控范围内；
   * 钩子本身是 POSIX sh，逻辑在 macOS / Linux 上验证。
   */
  describe.skipIf(process.platform === 'win32')('Husky 生产入口', () => {
    type LfsContent = 'none' | 'tracked' | 'history';

    test('lint-staged 失败时提交钩子停止且不运行 Sumi', () => {
      const dir = mkdtempSync(path.join(tmpdir(), 'topos-pre-commit-hook-'));
      try {
        const launcher = path.join(dir, 'node_modules/@fantasticit/sumi/dist/bin.js');
        mkdirSync(path.dirname(launcher), { recursive: true });
        writeFileSync(launcher, '');
        const bin = path.join(dir, 'bin');
        mkdirSync(bin);
        writeFileSync(path.join(bin, 'pnpm'), '#!/bin/sh\nexit 3\n', { mode: 0o755 });
        writeFileSync(path.join(bin, 'node'), '#!/bin/sh\necho Sumi 不应运行 >&2\n', {
          mode: 0o755,
        });
        const result = spawnSync('/bin/sh', [path.join(repoRoot, '.husky/pre-commit')], {
          cwd: dir,
          env: { PATH: `${bin}:${process.env.PATH}` },
          encoding: 'utf8',
        });

        expect(result.status).toBe(3);
        expect(result.stderr).not.toContain('Sumi 不应运行');
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    /** 合成仓库：`tracked` 当前检出有 LFS 跟踪文件；`history` 只有更早一笔提交声明过 LFS。 */
    function syntheticRepository(root: string, content: LfsContent): string {
      const repo = path.join(root, 'repo');
      mkdirSync(repo);
      runGit(repo, 'init', '--quiet', '--initial-branch=main');
      runGit(repo, 'config', 'user.name', 'Topos Test');
      runGit(repo, 'config', 'user.email', 'tester@localhost');
      if (content !== 'none') {
        writeFileSync(
          path.join(repo, '.gitattributes'),
          '*.bin filter=lfs diff=lfs merge=lfs -text\n',
        );
        writeFileSync(path.join(repo, 'atlas.bin'), 'version https://git-lfs.github.com/spec/v1\n');
        runGit(repo, 'add', '.');
        runGit(repo, 'commit', '--quiet', '-m', '带 LFS 规则');
      }
      if (content === 'history') {
        runGit(repo, 'rm', '--quiet', '.gitattributes', 'atlas.bin');
      }
      writeFileSync(path.join(repo, 'readme.md'), '说明\n');
      runGit(repo, 'add', '.');
      runGit(repo, 'commit', '--quiet', '-m', '普通提交');
      return repo;
    }

    /**
     * 在合成仓库里以假的 node / git-lfs 与真的 git 执行钩子，记录 node 与 git-lfs 收到的参数与标准输入。
     * PATH 只含临时目录，git 用绝对路径软链进去；机器上真实安装的 git-lfs 不会被看见。
     * 合成仓库经 `runGit`（剥掉 GIT_* 环境）建立，钩子进程的环境也只给 PATH 与 HOME。
     */
    function runHook(options: {
      readonly content: LfsContent;
      readonly gateExit?: number;
      readonly sumiExit?: number;
      readonly withLfs?: boolean;
    }) {
      const dir = mkdtempSync(path.join(tmpdir(), 'topos-pre-push-hook-'));
      try {
        const repo = syntheticRepository(dir, options.content);
        mkdirSync(path.join(repo, 'node_modules/@fantasticit/sumi/dist'), { recursive: true });
        writeFileSync(path.join(repo, 'node_modules/@fantasticit/sumi/dist/bin.js'), '');
        const head = runGit(repo, 'rev-parse', 'HEAD');
        const refs = `refs/heads/feat ${head} refs/heads/feat ${'0'.repeat(40)}`;
        const bin = path.join(dir, 'bin');
        mkdirSync(bin);
        const recorder = (name: string, exit: number) =>
          `#!/bin/sh\nprintf '%s\\n' "$*" > "${dir}/${name}.args"\ncat > "${dir}/${name}.stdin"\nexit ${exit}\n`;
        const nodeRecorder = `#!/bin/sh\nname=node\n[ "$1" = ./node_modules/@fantasticit/sumi/dist/bin.js ] && name=sumi\nprintf '%s\\n' "$*" > "${dir}/$name.args"\ncat > "${dir}/$name.stdin"\n[ "$name" = sumi ] && exit ${options.sumiExit ?? 0}\nexit ${options.gateExit ?? 0}\n`;
        const tools: Array<[string, string]> = [['node', nodeRecorder]];
        if (options.withLfs !== false) {
          tools.push(['git-lfs', recorder('git-lfs', 0)]);
        }
        for (const [name, body] of tools) {
          writeFileSync(path.join(bin, name), body);
          chmodSync(path.join(bin, name), 0o755);
        }
        for (const name of ['cat', 'git', 'grep', 'mktemp', 'rm']) {
          const real = execFileSync('/bin/sh', ['-c', `command -v ${name}`], {
            encoding: 'utf8',
          }).trim();
          symlinkSync(real, path.join(bin, name));
        }
        const result = spawnSync(
          '/bin/sh',
          ['-e', path.join(repoRoot, '.husky/pre-push'), 'origin', 'https://127.0.0.1/topos.git'],
          { cwd: repo, input: `${refs}\n`, env: { PATH: bin, HOME: dir }, encoding: 'utf8' },
        );
        const read = (file: string) => {
          try {
            return readFileSync(path.join(dir, file), 'utf8');
          } catch {
            return undefined;
          }
        };
        return {
          refs,
          status: result.status,
          gate: { args: read('node.args'), stdin: read('node.stdin') },
          sumi: { args: read('sumi.args'), stdin: read('sumi.stdin') },
          lfs: { args: read('git-lfs.args'), stdin: read('git-lfs.stdin') },
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    test('有 LFS 跟踪文件时推送门禁与 git-lfs 依次拿到同一份远端参数与原样的待推 ref', () => {
      const run = runHook({ content: 'tracked' });

      expect(run.status).toBe(0);
      expect(run.gate).toEqual({
        args: 'tools/pre-push.mjs origin https://127.0.0.1/topos.git\n',
        stdin: `${run.refs}\n`,
      });
      expect(run.lfs).toEqual({
        args: 'pre-push origin https://127.0.0.1/topos.git\n',
        stdin: `${run.refs}\n`,
      });
      expect(run.sumi).toEqual({
        args: './node_modules/@fantasticit/sumi/dist/bin.js gate origin https://127.0.0.1/topos.git\n',
        stdin: `${run.refs}\n`,
      });
    });

    test('推送门禁失败时原样返回失败码，且不上传 LFS 对象', () => {
      const run = runHook({ content: 'tracked', gateExit: 3 });

      expect(run.status).toBe(3);
      expect(run.lfs.args).toBeUndefined();
    });

    test('Sumi 评审未通过时在 Topos 行为回归前阻止推送', () => {
      const run = runHook({ content: 'tracked', sumiExit: 4 });

      expect(run.status).toBe(4);
      expect(run.gate.args).toBeUndefined();
      expect(run.lfs.args).toBeUndefined();
    });

    test('有 LFS 跟踪文件而未安装 git-lfs 时在 Topos 行为门禁前阻止推送', () => {
      const run = runHook({ content: 'tracked', withLfs: false });

      expect(run.status).not.toBe(0);
      expect(run.gate.args).toBeUndefined();
    });

    test('只有待推历史里声明过 LFS 时，同样要求 git-lfs 并上传', () => {
      expect(runHook({ content: 'history', withLfs: false }).status).not.toBe(0);
      const run = runHook({ content: 'history' });
      expect(run.status).toBe(0);
      expect(run.lfs.args).toBe('pre-push origin https://127.0.0.1/topos.git\n');
    });

    test('没有任何 LFS 内容时不要求安装 git-lfs，也不调用它', () => {
      const run = runHook({ content: 'none', withLfs: false });

      expect(run.status).toBe(0);
      expect(run.gate.args).toBe('tools/pre-push.mjs origin https://127.0.0.1/topos.git\n');
      expect(run.lfs.args).toBeUndefined();
    });
  });

  test('脚本入口接入完整选择流程', () => {
    const output = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'tools/pre-push.mjs'), 'origin'],
      {
        cwd: repoRoot,
        input: '',
        encoding: 'utf8',
        // 回执目录指到临时位置：用例不得读写用户缓存里的真实回执。
        env: {
          ...process.env,
          TOPOS_TEST_RECEIPTS_DIR: mkdtempSync(path.join(tmpdir(), 'topos-receipts-')),
        },
      },
    );

    expect(output).toContain('跳过测试');
  });

  test('解析更新并忽略删除远端分支', () => {
    const zero = '0'.repeat(40);
    const input = [
      `refs/heads/feat/a aaa refs/heads/feat/a bbb`,
      `refs/heads/old ${zero} refs/heads/old ccc`,
    ].join('\n');

    expect(parsePushUpdates(input)).toEqual([
      {
        localRef: 'refs/heads/feat/a',
        localSha: 'aaa',
        remoteRef: 'refs/heads/feat/a',
        remoteSha: 'bbb',
      },
    ]);
  });

  test('拒绝测试对象不是当前 HEAD 的推送', () => {
    expect(pushContextProblem(['other'], 'head', '')).toContain('当前 HEAD');
  });

  test('拒绝在脏工作树上测试待推提交', () => {
    expect(pushContextProblem(['head'], 'head', ' M packages/topos-core/src/index.ts')).toContain(
      '未提交改动',
    );
  });

  test('允许多个 ref 指向同一个干净 HEAD', () => {
    expect(pushContextProblem(['head', 'head'], 'head', '')).toBeNull();
  });

  test('按远端与本地提交的端点精确读取推送文件', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-affected-tests-'));
    const binDirectory = mkdtempSync(path.join(tmpdir(), 'topos-fake-pnpm-'));
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      runGit(directory, 'config', 'core.autocrlf', 'false');
      mkdirSync(path.join(directory, 'packages/topos-core/src'), { recursive: true });
      mkdirSync(path.join(directory, 'packages/topos-core/test'), { recursive: true });
      writeFileSync(
        path.join(directory, 'package.json'),
        `${JSON.stringify({ name: 'root', private: true })}\n`,
      );
      writeFileSync(path.join(directory, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
      writeFileSync(
        path.join(directory, 'packages/topos-core/package.json'),
        `${JSON.stringify({
          name: '@topos/core',
          scripts: {
            test: 'vitest run',
            'test:coverage': 'vitest run --coverage',
            typecheck: 'tsc --noEmit',
          },
        })}\n`,
      );
      writeFileSync(path.join(directory, 'packages/topos-core/src/old.ts'), 'export {};\n');
      writeFileSync(
        path.join(directory, 'packages/topos-core/test/new.test.ts'),
        "import { test } from 'vitest';\ntest('旧行为', () => undefined);\n",
      );
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '初始提交');
      const before = runGit(directory, 'rev-parse', 'HEAD');

      writeFileSync(path.join(directory, 'packages/topos-core/src/new.ts'), 'export {};\n');
      writeFileSync(
        path.join(directory, 'packages/topos-core/test/new.test.ts'),
        "import { test } from 'vitest';\ntest('新行为', () => undefined);\n",
      );
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '修改核心');
      const after = runGit(directory, 'rev-parse', 'HEAD');

      expect(
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/main',
              localSha: after,
              remoteRef: 'refs/heads/main',
              remoteSha: before,
            },
          ],
          directory,
          'origin',
        ),
      ).toEqual(['packages/topos-core/src/new.ts', 'packages/topos-core/test/new.test.ts']);

      expect(() =>
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/main',
              localSha: after,
              remoteRef: 'refs/heads/main',
              remoteSha: 'f'.repeat(40),
            },
          ],
          directory,
          'origin',
        ),
      ).toThrow('git fetch origin');

      const input = `refs/heads/main ${after} refs/heads/main ${before}\n`;
      const fakeEnvironment = fakePnpmEnvironment(binDirectory, [
        { name: 'root', path: directory, private: true },
        {
          name: '@topos/core',
          path: path.join(directory, 'packages/topos-core'),
          private: false,
        },
      ]);
      const entry = path.join(repoRoot, 'tools/pre-push.mjs');
      // 此夹具只验证后续测试计划；基础检查的真实失败路径由 push-basic-checks.test.ts 验证。
      for (const cli of ['eslint/bin/eslint.js', 'prettier/bin/prettier.cjs']) {
        const target = path.join(directory, 'node_modules', cli);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, 'process.exit(0);\n');
      }
      writeFileSync(path.join(directory, '.git/info/exclude'), 'node_modules/\n');
      const invoked = spawnSync(process.execPath, [entry, 'origin'], {
        cwd: directory,
        input,
        encoding: 'utf8',
        // 回执目录指到临时位置：夹具仓的 tree 是确定的，写进用户缓存会让下一次运行误判「已有回执」而跳过。
        env: {
          ...fakeEnvironment,
          TOPOS_TEST_RECEIPTS_DIR: mkdtempSync(path.join(tmpdir(), 'topos-receipts-')),
        },
      });
      expect(invoked.status).toBe(0);
      /*
       * **这条断言此前只在 Windows 上成立。**
       *
       * `pre-push.mjs` 按平台选模式（`process.platform === 'win32' ? 'native-windows'
       * : 'full'`），而两种模式的计划形状本来就不一样：Windows 那条跑「全影响面类型
       * 检查 + 本次行为用例」两步，其余平台跑所属包的整包回归一步。断言里写的逐字是
       * 前者，于是它在 macOS 与 Linux 上必红。
       *
       * 红了没人撞见，是因为 tools 的用例只在推送涉及 tools 文件时才跑——这条在 main
       * 上躺了一周多。**按平台各钉一份，而不是把断言放宽到两边都能过**：放宽之后它就
       * 再也说不出「这个平台该跑什么」，而那正是这条用例唯一的价值。
       */
      const expectedCalls =
        process.platform === 'win32'
          ? [
              ['--recursive', '--filter', '@topos/core', 'run', 'typecheck'],
              ['--filter', '@topos/core', 'exec', 'vitest', 'run', 'test/new.test.ts'],
            ]
          : [['--recursive', '--filter', '@topos/core', 'run', 'test:coverage']];
      expect(
        readFileSync(fakeEnvironment.TOPOS_FAKE_RECORD as string, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
          .filter((args: string[]) => !args.includes('@topos/plugin-acceptance')),
      ).toEqual(expectedCalls);

      const failed = spawnSync(process.execPath, [entry, 'origin'], {
        cwd: directory,
        input,
        encoding: 'utf8',
        env: { ...fakeEnvironment, TOPOS_FAKE_RUN_EXIT: '7' },
      });
      expect(failed.status).toBe(7);

      const executed: unknown[] = [];
      const messages: string[] = [];
      const result = runAffectedTestsForPush(
        input,
        directory,
        'origin',
        (plan) => executed.push(plan),
        (message) => messages.push(message),
      );
      expect(withoutBoundaryAudit(result.plans)).toEqual([
        { script: 'test:coverage', packages: ['@topos/core'] },
      ]);
      expect(executed).toEqual(result.plans);
      expect(messages.join('')).toContain(
        'pnpm --recursive --filter @topos/core run test:coverage',
      );

      const nativePlans = runAffectedTestsForPush(
        input,
        directory,
        'origin',
        () => undefined,
        () => undefined,
        'native-windows',
      ).plans;
      expect(nativePlans).toEqual([
        { script: 'typecheck', packages: ['@topos/core'] },
        {
          script: 'test:files',
          packages: ['@topos/core'],
          tests: ['test/new.test.ts'],
        },
        {
          script: 'test:files',
          packages: ['@topos/plugin-acceptance'],
          tests: ['test/package'],
        },
      ]);

      try {
        expect(() =>
          runAffectedTestsForPush(
            input,
            directory,
            'origin',
            () =>
              writeFileSync(
                path.join(directory, 'packages/topos-core/src/new.ts'),
                'export const changedDuringTest = true;\n',
              ),
            () => undefined,
          ),
        ).toThrow('未提交改动');
      } finally {
        writeFileSync(path.join(directory, 'packages/topos-core/src/new.ts'), 'export {};\n');
      }

      const nonHead = `refs/heads/main ${before} refs/heads/main ${'0'.repeat(40)}\n`;
      expect(() =>
        runAffectedTestsForPush(
          nonHead,
          directory,
          'origin',
          () => undefined,
          () => undefined,
        ),
      ).toThrow('当前 HEAD');

      runGit(directory, 'update-ref', 'refs/remotes/origin/main', before);
      runGit(directory, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
      expect(
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/feat/core',
              localSha: after,
              remoteRef: 'refs/heads/feat/core',
              remoteSha: '0'.repeat(40),
            },
          ],
          directory,
          'origin',
        ),
      ).toEqual(['packages/topos-core/src/new.ts', 'packages/topos-core/test/new.test.ts']);

      writeFileSync(path.join(directory, 'dirty.txt'), '未提交\n');
      expect(() =>
        runAffectedTestsForPush(
          input,
          directory,
          'origin',
          () => undefined,
          () => undefined,
        ),
      ).toThrow('未提交改动');
    } finally {
      rmSync(directory, { recursive: true, force: true });
      rmSync(binDirectory, { recursive: true, force: true });
    }
  });

  test('已 rebase 的分支强制推送只检查相对最新主分支的改动', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-rebased-push-'));
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      runGit(directory, 'config', 'core.autocrlf', 'false');
      writeFileSync(path.join(directory, 'base.ts'), 'export const base = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '初始提交');

      runGit(directory, 'checkout', '--quiet', '-b', 'feature');
      writeFileSync(path.join(directory, 'feature.ts'), 'export const feature = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '功能提交');
      const remoteFeature = runGit(directory, 'rev-parse', 'HEAD');

      runGit(directory, 'checkout', '--quiet', 'main');
      writeFileSync(path.join(directory, 'upstream.ts'), 'export const upstream = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '主分支前进');
      const main = runGit(directory, 'rev-parse', 'HEAD');
      runGit(directory, 'update-ref', 'refs/remotes/origin/main', main);
      runGit(directory, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

      runGit(directory, 'checkout', '--quiet', '-b', 'rebased');
      writeFileSync(path.join(directory, 'feature.ts'), 'export const feature = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', 'rebase 后的功能提交');
      const localFeature = runGit(directory, 'rev-parse', 'HEAD');

      expect(
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/rebased',
              localSha: localFeature,
              remoteRef: 'refs/heads/feature',
              remoteSha: remoteFeature,
            },
          ],
          directory,
          'origin',
        ),
      ).toEqual(['feature.ts']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('远端已声明默认分支时不猜测 main，未基于默认分支的重写必须退回旧分支基线', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-rewritten-push-'));
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      runGit(directory, 'config', 'core.autocrlf', 'false');
      writeFileSync(path.join(directory, 'base.ts'), 'export const base = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '初始提交');
      const base = runGit(directory, 'rev-parse', 'HEAD');

      runGit(directory, 'checkout', '--quiet', '-b', 'feature');
      writeFileSync(path.join(directory, 'old-feature.ts'), 'export const old = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '旧功能提交');
      const remoteFeature = runGit(directory, 'rev-parse', 'HEAD');

      runGit(directory, 'checkout', '--quiet', 'main');
      writeFileSync(path.join(directory, 'main.ts'), 'export const main = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '非默认 main 前进');
      const main = runGit(directory, 'rev-parse', 'HEAD');
      runGit(directory, 'update-ref', 'refs/remotes/origin/main', main);

      runGit(directory, 'checkout', '--quiet', '-b', 'develop', base);
      writeFileSync(path.join(directory, 'develop.ts'), 'export const develop = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '默认分支前进');
      const develop = runGit(directory, 'rev-parse', 'HEAD');
      runGit(directory, 'update-ref', 'refs/remotes/origin/develop', develop);
      runGit(directory, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');

      runGit(directory, 'checkout', '--quiet', '-b', 'rewritten', main);
      writeFileSync(path.join(directory, 'new-feature.ts'), 'export const current = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '重写后的功能提交');
      const localFeature = runGit(directory, 'rev-parse', 'HEAD');

      expect(
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/rewritten',
              localSha: localFeature,
              remoteRef: 'refs/heads/feature',
              remoteSha: remoteFeature,
            },
          ],
          directory,
          'origin',
        ),
      ).toEqual(['main.ts', 'new-feature.ts', 'old-feature.ts']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('新分支与远端默认分支没有共同历史时检查完整文件树，不回退猜测 main', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-unrelated-default-'));
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      runGit(directory, 'config', 'core.autocrlf', 'false');
      writeFileSync(path.join(directory, 'main.ts'), 'export const main = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', 'main 提交');
      const main = runGit(directory, 'rev-parse', 'HEAD');
      runGit(directory, 'update-ref', 'refs/remotes/origin/main', main);

      runGit(directory, 'checkout', '--quiet', '--orphan', 'develop');
      runGit(directory, 'rm', '--quiet', '-rf', '.');
      writeFileSync(path.join(directory, 'develop.ts'), 'export const develop = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '无共同历史的默认分支');
      const develop = runGit(directory, 'rev-parse', 'HEAD');
      runGit(directory, 'update-ref', 'refs/remotes/origin/develop', develop);
      runGit(directory, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/develop');

      runGit(directory, 'checkout', '--quiet', 'main');
      runGit(directory, 'checkout', '--quiet', '-b', 'feature');
      writeFileSync(path.join(directory, 'feature.ts'), 'export const feature = true;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '新功能分支');
      const localFeature = runGit(directory, 'rev-parse', 'HEAD');

      expect(
        changedFilesForPush(
          [
            {
              localRef: 'refs/heads/feature',
              localSha: localFeature,
              remoteRef: 'refs/heads/feature',
              remoteSha: '0'.repeat(40),
            },
          ],
          directory,
          'origin',
        ),
      ).toEqual(['feature.ts', 'main.ts']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('未分类界面源码在任何构建或测试启动前阻断', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-unclassified-app-'));
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      runGit(directory, 'config', 'core.autocrlf', 'false');
      mkdirSync(path.join(directory, 'packages/topos-app/src'), { recursive: true });
      mkdirSync(path.join(directory, 'packages/topos-app/test'), { recursive: true });
      writeFileSync(
        path.join(directory, 'package.json'),
        `${JSON.stringify({ name: 'root', private: true })}\n`,
      );
      writeFileSync(path.join(directory, 'pnpm-workspace.yaml'), "packages:\n  - 'packages/*'\n");
      writeFileSync(
        path.join(directory, 'packages/topos-app/package.json'),
        `${JSON.stringify({
          name: '@topos/app',
          scripts: { build: 'vite build', 'test:coverage': 'vitest run --coverage' },
        })}\n`,
      );
      const source = path.join(directory, 'packages/topos-app/src/NewPane.tsx');
      const setup = path.join(directory, 'packages/topos-app/test/setup.ts');
      writeFileSync(source, 'export const value = 1;\n');
      writeFileSync(setup, 'export const setupValue = 1;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '初始提交');
      const before = runGit(directory, 'rev-parse', 'HEAD');

      writeFileSync(source, 'export const value = 2;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '修改界面');
      const after = runGit(directory, 'rev-parse', 'HEAD');
      const input = `refs/heads/main ${after} refs/heads/main ${before}\n`;
      const executed: unknown[] = [];

      expect(() =>
        runAffectedTestsForPush(
          input,
          directory,
          'origin',
          (plan) => executed.push(plan),
          () => undefined,
        ),
      ).toThrow('packages/topos-app/src/NewPane.tsx');
      expect(executed).toEqual([]);

      writeFileSync(setup, 'export const setupValue = 2;\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '修改共享测试准备');
      const setupAfter = runGit(directory, 'rev-parse', 'HEAD');
      const setupInput = `refs/heads/main ${setupAfter} refs/heads/main ${after}\n`;
      const setupExecuted: unknown[] = [];
      const setupResult = runAffectedTestsForPush(
        setupInput,
        directory,
        'origin',
        (plan) => setupExecuted.push(plan),
        () => undefined,
      );
      expect(withoutBoundaryAudit(setupResult.plans)).toEqual([
        { script: 'test:coverage', packages: ['@topos/app'] },
      ]);
      expect(setupExecuted).toEqual(setupResult.plans);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

/**
 * **`new Set([...])` 遇到重复项是静默去重。**
 *
 * 比 `new Map` 那种「后来者胜出」更难看见：连「胜出」都谈不上，两条一模一样的项并排
 * 躺着，各自带一段说明注释，谁也不知道另一段在。`App.tsx` 真的这么躺过一次——`main`
 * 一份、另一条分支一份，rebase 把两份都留下了，是评审逐条数出来才发现的。
 *
 * 这类错误**整个测试面都看不见**：`Set` 一构造完就没有「重复」这回事了，任何断言都只
 * 能断到去重后的结果上。所以判据必须落在构造之前，并在模块加载时就抛。
 *
 * 这里钉的是那个判据本身：它认得出重复、并且对当前这张表回空。第二条断言等价于
 * 「模块此刻加载得起来」，但失败消息说得出原因。
 */
describe('整包回归表不许有重复项', () => {
  test('同一个文件登记两次会被认出来', () => {
    expect(duplicatedCoverageFiles(['a', 'b', 'a'])).toEqual(['a']);
    expect(duplicatedCoverageFiles(['a', 'b'])).toEqual([]);
  });

  test('当前这张表没有重复项——有的话模块加载就抛了', async () => {
    const scope = await import('./affected-tests.mjs');

    expect(scope.duplicatedCoverageFiles).toBeTypeOf('function');
  });
});

/**
 * **`new Map([...])` 遇到重复键是后来者胜、且一声不吭。**
 *
 * 与上面 `Set` 那道是同一个病的两种表现：那边静默去重，这边静默覆盖。**这边更毒**——
 * 靠前那条连同它上面整段判据论证从落地起就是死的，表上写着 25 份用例、实际读出来 4 份，
 * 而整个测试面都看不见：Map 一构造完就没有「重复」这回事了。
 *
 * 这不是假想：合并 `main` 时 `AppComposer.tsx` 与 `ComposerDock.tsx` 就正这么躺着，是
 * 评审逐条数出来的。所以判据落在构造之前，且模块加载时就抛。
 */
describe('登记表不许有重复键', () => {
  test('同一个文件登记两次会被认出来', () => {
    expect(
      duplicatedTargetKeys([
        ['a', []],
        ['b', []],
        ['a', []],
      ]),
    ).toEqual(['a']);
    expect(
      duplicatedTargetKeys([
        ['a', []],
        ['b', []],
      ]),
    ).toEqual([]);
  });

  test('当前这张表没有重复键——有的话模块加载就抛了', async () => {
    const scope = await import('./affected-tests.mjs');

    expect(scope.duplicatedTargetKeys).toBeTypeOf('function');
  });
});

describe('锁文件新增依赖的回归范围', () => {
  test('只给界面新增依赖时仅带入界面及其真实反向依赖', () => {
    const before = JSON.stringify({
      lockfileVersion: '9.0',
      settings: { autoInstallPeers: true },
      importers: { '.': {}, 'packages/topos-app': {}, 'packages/topos-core': {} },
      packages: {},
      snapshots: {},
    });
    const after = JSON.stringify({
      ...JSON.parse(before),
      importers: {
        ...JSON.parse(before).importers,
        'packages/topos-app': {
          devDependencies: { playwright: { specifier: '1.62.1', version: '1.62.1' } },
        },
      },
      packages: { 'playwright@1.62.1': { resolution: { integrity: 'sha512-local' } } },
      snapshots: { 'playwright@1.62.1': {} },
    });
    const files = lockfileWorkspaceFiles(before, after, repositoryWorkspaces());
    expect(files).toEqual(['packages/topos-app/package.json']);
    expect(affectedWorkspaceNames(files!, repositoryWorkspaces())).toEqual([
      '@topos/app',
      '@topos/plugin-acceptance',
    ]);
  });
});

function dependencyLock() {
  return {
    lockfileVersion: '9.0',
    settings: { autoInstallPeers: true },
    importers: { '.': {}, 'packages/topos-app': {}, 'packages/topos-core': {} },
    packages: { 'shared@1.0.0': { resolution: { integrity: 'sha512-before' } } },
    snapshots: { 'shared@1.0.0': {} },
  };
}

describe('锁文件范围的保守回退', () => {
  test.each([
    { packages: { 'shared@1.0.0': { resolution: { integrity: 'sha512-after' } } } },
    { snapshots: { 'shared@1.0.0': { dependencies: { nested: '2.0.0' } } } },
    { packages: {} },
    { snapshots: {} },
    { settings: { autoInstallPeers: false } },
    { lockfileVersion: '10.0' },
    { importers: { '.': { dependencies: { shared: '1.0.0' } } } },
    { importers: { ...dependencyLock().importers, 'unknown/package': {} } },
    { importers: { '.': {}, 'packages/topos-core': {} } },
    {
      importers: dependencyLock().importers,
      snapshots: { ...dependencyLock().snapshots, 'orphan@1.0.0': {} },
    },
  ])('共享记录或无法归属的变更保留全仓回归：%j', (change) => {
    const before = dependencyLock();
    const changedImporter = {
      ...before.importers,
      'packages/topos-app': { dependencies: { shared: '1.0.0' } },
    };
    expect(
      lockfileWorkspaceFiles(
        JSON.stringify(before),
        JSON.stringify({ ...before, importers: changedImporter, ...change }),
        repositoryWorkspaces(),
      ),
    ).toBeNull();
  });

  test.each([null, '', 'invalid: [', 'lockfileVersion: 9.0', '[]'])(
    '缺失或无效锁文件不缩小范围：%s',
    (invalid) => {
      const valid = JSON.stringify(dependencyLock());
      expect(lockfileWorkspaceFiles(invalid, valid, repositoryWorkspaces())).toBeNull();
      expect(lockfileWorkspaceFiles(valid, invalid, repositoryWorkspaces())).toBeNull();
    },
  );

  test('只改排版无需把任何包算作依赖变化', () => {
    const before = dependencyLock();
    expect(
      lockfileWorkspaceFiles(
        JSON.stringify(before),
        JSON.stringify(before, null, 2),
        repositoryWorkspaces(),
      ),
    ).toEqual([]);
  });

  test('核心依赖新增仍带入运行时下游', () => {
    const before = dependencyLock();
    const after = {
      ...before,
      importers: {
        ...before.importers,
        'packages/topos-core': {
          dependencies: { shared: { specifier: '1.0.0', version: '1.0.0' } },
        },
      },
    };
    const files = lockfileWorkspaceFiles(
      JSON.stringify(before),
      JSON.stringify(after),
      repositoryWorkspaces(),
    );
    expect(files).toEqual(['packages/topos-core/package.json']);
    expect(affectedWorkspaceNames(files!, repositoryWorkspaces())).toEqual(
      expect.arrayContaining(['@topos/core', '@topos/host', '@topos/cli', 'topos-desktop']),
    );
  });

  test.each(['app', 'desktop'])(
    '真实推送流程读取两个提交的锁文件并执行所属包计划：%s',
    (target) => {
      const directory = mkdtempSync(path.join(tmpdir(), 'topos-lock-push-'));
      try {
        runGit(directory, 'init', '--quiet', '--initial-branch=main');
        runGit(directory, 'config', 'user.name', 'Topos Test');
        runGit(directory, 'config', 'user.email', 'tester@localhost');
        writeFileSync(
          path.join(directory, 'package.json'),
          JSON.stringify({ name: 'root', private: true }),
        );
        writeFileSync(path.join(directory, 'pnpm-workspace.yaml'), "packages: ['packages/*']\n");
        for (const name of ['app', 'core', 'desktop']) {
          mkdirSync(path.join(directory, `packages/topos-${name}`), { recursive: true });
          writeFileSync(
            path.join(directory, `packages/topos-${name}/package.json`),
            JSON.stringify({
              name: name === 'desktop' ? 'topos-desktop' : `@topos/${name}`,
              scripts: {
                test: 'vitest run',
                'test:coverage': 'vitest run --coverage',
                'test:portable': 'vitest run test/package-portable.test.ts',
              },
            }),
          );
        }
        const before = dependencyLock();
        writeFileSync(path.join(directory, 'pnpm-lock.yaml'), JSON.stringify(before));
        runGit(directory, 'add', '.');
        runGit(directory, 'commit', '--quiet', '-m', '初始依赖');
        const base = runGit(directory, 'rev-parse', 'HEAD');
        const after = {
          ...before,
          importers: {
            ...before.importers,
            [`packages/topos-${target}`]: {
              devDependencies: { shared: { specifier: '1.0.0', version: '1.0.0' } },
            },
          },
        };
        writeFileSync(path.join(directory, 'pnpm-lock.yaml'), JSON.stringify(after));
        runGit(directory, 'add', '.');
        runGit(directory, 'commit', '--quiet', '-m', '界面新增依赖');
        const head = runGit(directory, 'rev-parse', 'HEAD');
        const executed: unknown[] = [];
        const result = runAffectedTestsForPush(
          `refs/heads/main ${head} refs/heads/main ${base}\n`,
          directory,
          'origin',
          (plan) => executed.push(plan),
          () => undefined,
        );
        expect(result.files).toEqual(['pnpm-lock.yaml']);
        const expectedPackage = target === 'desktop' ? 'topos-desktop' : '@topos/app';
        expect(result.affected.filter((name) => name !== '@topos/plugin-acceptance')).toEqual([
          expectedPackage,
        ]);
        expect(withoutBoundaryAudit(executed as ReturnType<typeof testPlansForChanges>)).toEqual([
          {
            script: target === 'desktop' ? 'test:desktop' : 'test:coverage',
            packages: [expectedPackage],
          },
        ]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});

describe('根清单只新增脚本的回归范围', () => {
  const manifest = (scripts: Record<string, string>, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ name: 'root', private: true, scripts, ...extra });

  test('只新增脚本时返回新增名与按字面量调用它们的根脚本；其余情况返回 null', () => {
    const before = manifest({ test: 'vitest run', lint: 'eslint .' });
    expect(
      rootScriptChanges(
        before,
        manifest({
          test: 'vitest run',
          lint: 'eslint .',
          'verify:affected': 'node tools/verify-affected.mjs',
        }),
      ),
    ).toEqual(['verify:affected']);
    expect(rootScriptChanges(before, before)).toEqual([]);
    // 改写或删除已有脚本会改变已有命令的行为，调用方式无法穷举：全仓
    expect(
      rootScriptChanges(before, manifest({ test: 'vitest run --bail', lint: 'eslint .' })),
    ).toBeNull();
    expect(rootScriptChanges(before, manifest({ test: 'vitest run' }))).toBeNull();
    // 新增被已有根脚本调用的 x:b：直接与间接调用它的 a、c 一并计入
    expect(
      rootScriptChanges(
        manifest({ a: 'pnpm run x:b', c: 'pnpm a && pnpm lint', lint: 'eslint .' }),
        manifest({
          a: 'pnpm run x:b',
          'x:b': 'vitest run',
          c: 'pnpm a && pnpm lint',
          lint: 'eslint .',
        }),
      ),
    ).toEqual(['a', 'c', 'x:b']);
    // 调用方定义在被调方之前：只扫一遍传不到 c，必须迭代到不再增长
    expect(
      rootScriptChanges(
        manifest({ c: 'pnpm a', a: 'pnpm run x:b' }),
        manifest({ c: 'pnpm a', a: 'pnpm run x:b', 'x:b': 'vitest run' }),
      ),
    ).toEqual(['a', 'c', 'x:b']);
    // 按字面量包含匹配：新增 test:unit 会带出 test:unit:watch，范围偏宽不偏窄
    expect(
      rootScriptChanges(
        manifest({ 'test:unit:watch': 'pnpm test:unit --watch' }),
        manifest({ 'test:unit': 'vitest run', 'test:unit:watch': 'pnpm test:unit --watch' }),
      ),
    ).toEqual(['test:unit', 'test:unit:watch']);
    // 允许名单之外的新增名可能被包管理器隐式调用（生命周期、pre/post 钩子、pnpm:*），或无命名空间：全仓
    for (const hook of [
      'prelint',
      'posttest',
      'pretest:tools',
      'prepare',
      'install',
      'dependencies',
      'pnpm:devPreinstall',
      'release',
    ]) {
      expect(
        rootScriptChanges(
          before,
          manifest({ test: 'vitest run', lint: 'eslint .', [hook]: 'node x.mjs' }),
        ),
      ).toBeNull();
    }
    // 按正则或通配批量调用时还原不出调用关系，保留全仓回归
    for (const batch of [
      'pnpm run "/^lint:.*/"',
      'pnpm run --parallel "/^lint:.*/"',
      'pnpm run -r /^lint:/',
      'pnpm "/^lint:/"',
      'npm-run-all lint:*',
      'run-p lint:*',
      'concurrently "pnpm:lint:*"',
    ]) {
      expect(
        rootScriptChanges(
          manifest({ lint: batch }),
          manifest({ lint: batch, 'lint:a': 'eslint a' }),
        ),
      ).toBeNull();
    }
    // 相对路径里的斜杠不算批量调用，范围照常缩小
    expect(
      rootScriptChanges(
        manifest({ lint: 'node tools/lint.mjs' }),
        manifest({ lint: 'node tools/lint.mjs', 'lint:a': 'eslint a' }),
      ),
    ).toEqual(['lint:a']);
    expect(
      rootScriptChanges(
        before,
        manifest({ test: 'vitest run', lint: 'eslint .' }, { devDependencies: { vite: '6.0.0' } }),
      ),
    ).toBeNull();
    expect(rootScriptChanges(before, '{')).toBeNull();
    expect(rootScriptChanges(before, JSON.stringify({ name: 'root', scripts: 'x' }))).toBeNull();
  });

  function rootManifestRepo(): { directory: string; base: string } {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-root-manifest-push-'));
    runGit(directory, 'init', '--quiet', '--initial-branch=main');
    runGit(directory, 'config', 'user.name', 'Topos Test');
    runGit(directory, 'config', 'user.email', 'tester@localhost');
    writeFileSync(path.join(directory, 'package.json'), manifest({ test: 'vitest run' }));
    writeFileSync(
      path.join(directory, 'pnpm-workspace.yaml'),
      "packages: ['packages/*', 'tools']\n",
    );
    const scripts = { test: 'vitest run', 'test:coverage': 'vitest run --coverage' };
    for (const name of ['app', 'core']) {
      mkdirSync(path.join(directory, `packages/topos-${name}`), { recursive: true });
      writeFileSync(
        path.join(directory, `packages/topos-${name}/package.json`),
        JSON.stringify({ name: `@topos/${name}`, scripts }),
      );
    }
    mkdirSync(path.join(directory, 'tools'), { recursive: true });
    writeFileSync(
      path.join(directory, 'tools/package.json'),
      JSON.stringify({ name: '@topos/tools', scripts }),
    );
    // 工具测试按名字引用根脚本：改这条脚本只该跑工具包
    writeFileSync(
      path.join(directory, 'tools/verify.test.ts'),
      "const command = 'pnpm verify:affected';\n",
    );
    runGit(directory, 'add', '.');
    runGit(directory, 'commit', '--quiet', '-m', '初始');
    return { directory, base: runGit(directory, 'rev-parse', 'HEAD') };
  }

  function pushRootManifest(
    directory: string,
    base: string,
    next: string,
    mode: 'full' | 'native-windows' = 'full',
  ) {
    writeFileSync(path.join(directory, 'package.json'), next);
    runGit(directory, 'add', '.');
    runGit(directory, 'commit', '--quiet', '-m', '改根清单');
    const head = runGit(directory, 'rev-parse', 'HEAD');
    const executed: unknown[] = [];
    const result = runAffectedTestsForPush(
      `refs/heads/main ${head} refs/heads/main ${base}\n`,
      directory,
      'origin',
      (plan) => executed.push(plan),
      () => undefined,
      mode,
    );
    return {
      result,
      executed: withoutBoundaryAudit(executed as ReturnType<typeof testPlansForChanges>),
    };
  }

  test('真实推送流程：只新增一条根脚本时只跑引用它的工作区，不再全部包都跑', () => {
    const { directory, base } = rootManifestRepo();
    try {
      const { result, executed } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run', 'verify:affected': 'node tools/verify-affected.mjs' }),
      );
      expect(result.files).toEqual(['package.json']);
      expect(result.affected.filter((name) => name !== '@topos/plugin-acceptance')).toEqual([
        '@topos/tools',
      ]);
      expect(executed).toEqual([{ script: 'test:coverage', packages: ['@topos/tools'] }]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('真实推送流程：新增脚本被桌面包引用时，桌面包走无需构建的门禁入口', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'topos-root-manifest-desktop-'));
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      writeFileSync(path.join(directory, 'package.json'), manifest({ test: 'vitest run' }));
      writeFileSync(path.join(directory, 'pnpm-workspace.yaml'), "packages: ['packages/*']\n");
      mkdirSync(path.join(directory, 'packages/topos-desktop/src'), { recursive: true });
      writeFileSync(
        path.join(directory, 'packages/topos-desktop/package.json'),
        JSON.stringify({
          name: 'topos-desktop',
          scripts: {
            test: 'vitest run',
            'test:coverage': 'vitest run --coverage',
            'test:portable': 'vitest run test/package-portable.test.ts',
          },
        }),
      );
      writeFileSync(
        path.join(directory, 'packages/topos-desktop/src/sidecar.ts'),
        "export const command = 'pnpm topos:sidecar';\n",
      );
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '初始');
      const base = runGit(directory, 'rev-parse', 'HEAD');
      const { result, executed } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run', 'topos:sidecar': 'node sidecar.mjs' }),
      );
      expect(result.affected.filter((name) => name !== '@topos/plugin-acceptance')).toEqual([
        'topos-desktop',
      ]);
      expect(executed).toEqual([{ script: 'test:desktop', packages: ['topos-desktop'] }]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('真实推送流程：Windows 原生模式不缩小根清单，保持全部受影响包类型检查且不阻断', () => {
    const { directory, base } = rootManifestRepo();
    try {
      const { result } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run', 'verify:affected': 'node tools/verify-affected.mjs' }),
        'native-windows',
      );
      expect(result.affected).toEqual(
        expect.arrayContaining(['@topos/app', '@topos/core', '@topos/tools']),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('真实推送流程：同次推送里未登记的界面源码不因根清单缩小而新增阻断（与主干一致）', () => {
    const { directory, base } = rootManifestRepo();
    try {
      mkdirSync(path.join(directory, 'packages/topos-app/src'), { recursive: true });
      writeFileSync(
        path.join(directory, 'packages/topos-app/src/Unregistered.tsx'),
        'export const x = 1;\n',
      );
      const { result } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run', 'verify:affected': 'node tools/verify-affected.mjs' }),
      );
      expect(result.affected).toEqual(expect.arrayContaining(['@topos/app', '@topos/tools']));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('真实推送流程：根清单改了依赖时仍然全部包都跑', () => {
    const { directory, base } = rootManifestRepo();
    try {
      const { executed } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run' }, { devDependencies: { vite: '6.0.0' } }),
      );
      expect(executed).toEqual([
        { script: 'test:coverage', packages: ['@topos/app', '@topos/core', '@topos/tools'] },
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('嵌套工作区归到最长前缀；查找出错（提交不存在）时返回 null', () => {
    const { directory, base } = rootManifestRepo();
    try {
      mkdirSync(path.join(directory, 'tools/eslint-plugin-topos'), { recursive: true });
      writeFileSync(
        path.join(directory, 'tools/eslint-plugin-topos/rule.mjs'),
        "run('lint:rules');\n",
      );
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '嵌套工作区');
      const head = runGit(directory, 'rev-parse', 'HEAD');
      const workspaces = [{ directory: 'tools' }, { directory: 'tools/eslint-plugin-topos' }];
      expect(workspacesReferencingScripts(directory, head, ['lint:rules'], workspaces)).toEqual([
        'tools/eslint-plugin-topos/package.json',
      ]);
      expect(
        workspacesReferencingScripts(directory, head, ['verify:affected'], workspaces),
      ).toEqual(['tools/package.json']);
      expect(
        workspacesReferencingScripts(directory, 'f'.repeat(40), ['test'], workspaces),
      ).toBeNull();
      expect(workspacesReferencingScripts(directory, base, [], workspaces)).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('多个推送：任一推送的根清单改了脚本以外的字段就整体保留根清单，交给全仓规则', () => {
    const { directory, base } = rootManifestRepo();
    try {
      const commit = (text: string) => {
        writeFileSync(path.join(directory, 'package.json'), text);
        runGit(directory, 'add', '.');
        runGit(directory, 'commit', '--quiet', '-m', '改根清单');
        return runGit(directory, 'rev-parse', 'HEAD');
      };
      const scriptsOnly = commit(manifest({ test: 'vitest run', 'verify:affected': 'node x.mjs' }));
      runGit(directory, 'checkout', '--quiet', '-b', 'other', base);
      const dependencies = commit(
        manifest({ test: 'vitest run' }, { devDependencies: { vite: '6.0.0' } }),
      );
      const update = (localSha: string) => ({
        localRef: 'refs/heads/x',
        localSha,
        remoteRef: 'refs/heads/x',
        remoteSha: base,
      });
      const workspaces = [
        { directory: 'packages/topos-app' },
        { directory: 'packages/topos-core' },
        { directory: 'tools' },
      ];
      expect(
        scopeRootManifestForPush(
          ['package.json'],
          [update(scriptsOnly)],
          directory,
          'origin',
          workspaces,
        ),
      ).toEqual(['tools/package.json']);
      expect(
        scopeRootManifestForPush(
          ['package.json'],
          [update(scriptsOnly), update(dependencies)],
          directory,
          'origin',
          workspaces,
        ),
      ).toEqual(['package.json']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('真实推送流程：改写已有根脚本时仍然全部包都跑', () => {
    const { directory, base } = rootManifestRepo();
    try {
      const { executed } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run --bail' }),
      );
      expect(executed).toEqual([
        { script: 'test:coverage', packages: ['@topos/app', '@topos/core', '@topos/tools'] },
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('真实推送流程：新增的脚本名没有任何工作区引用时不跑测试', () => {
    const { directory, base } = rootManifestRepo();
    try {
      const { result, executed } = pushRootManifest(
        directory,
        base,
        manifest({ test: 'vitest run', 'release:notes': 'node x.mjs' }),
      );
      expect(result.affected).toEqual([]);
      expect(executed).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('应用模块边界的推送接线', () => {
  test.each([
    'packages/topos-app/src/shared/ui/RemoveControl.tsx',
    'packages/topos-app/src/features/capabilities/ui/capability-pane.module.css',
  ])('精确行为回归同时运行架构门禁：%s', (file) => {
    const workspaces = repositoryWorkspaces();
    const plans = testPlansForChanges(
      [file],
      affectedWorkspaceNames([file], workspaces),
      workspaces,
      true,
    );
    expect(
      plans.some(
        (plan) =>
          plan.packages.includes('@topos/app') &&
          plan.tests?.includes('test/package/module-boundaries.test.ts'),
      ),
    ).toBe(true);
  });
});
