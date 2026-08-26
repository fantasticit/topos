import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  affectedWorkspaceNames,
  changedFilesForPush,
  loadWorkspacePackages,
  parsePushUpdates,
  pushContextProblem,
  testPlansFor,
  type WorkspacePackage,
} from './affected-tests.mjs';

function runGit(directory: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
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

  test('仓库文档变化不运行用例', () => {
    expect(affectedWorkspaceNames(['README.md', 'rules/git-workflow.md'], workspaces)).toEqual([]);
  });

  test('包内说明文档变化不运行用例', () => {
    expect(affectedWorkspaceNames(['packages/topos-core/README.md'], workspaces)).toEqual([]);
  });

  test('无法归属的工作区路径按包删除或重命名处理并保守全量', () => {
    expect(affectedWorkspaceNames(['packages/removed/src/index.ts'], workspaces)).toEqual([
      '@topos/app',
      '@topos/core',
      '@topos/host',
      '@topos/plugin-work',
      '@topos/tools',
      'eslint-plugin-topos',
    ]);
  });

  test('覆盖率与普通测试按脚本能力分开执行', () => {
    expect(testPlansFor(['@topos/core', '@topos/tools'], workspaces)).toEqual([
      { script: 'test:coverage', packages: ['@topos/core'] },
      { script: 'test', packages: ['@topos/tools'] },
    ]);
  });

  test('产线包变化会运行通过开发依赖导入它的跨包集成测试', () => {
    const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
    const actual = loadWorkspacePackages(repoRoot);

    expect(affectedWorkspaceNames(['packages/topos-plugin-memory/src/store.ts'], actual)).toContain(
      '@topos/plugin-context',
    );
  });

  test('仅提供 lint 规则的开发依赖不会扩散运行时测试', () => {
    const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
    const actual = loadWorkspacePackages(repoRoot);

    expect(affectedWorkspaceNames(['tools/eslint-plugin-topos/index.cjs'], actual)).toEqual([
      'eslint-plugin-topos',
    ]);
  });
});

describe('pre-push 输入', () => {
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
    try {
      runGit(directory, 'init', '--quiet', '--initial-branch=main');
      runGit(directory, 'config', 'user.name', 'Topos Test');
      runGit(directory, 'config', 'user.email', 'tester@localhost');
      runGit(directory, 'config', 'core.autocrlf', 'false');
      mkdirSync(path.join(directory, 'packages/topos-core/src'), { recursive: true });
      writeFileSync(path.join(directory, 'packages/topos-core/src/old.ts'), 'export {};\n');
      runGit(directory, 'add', '.');
      runGit(directory, 'commit', '--quiet', '-m', '初始提交');
      const before = runGit(directory, 'rev-parse', 'HEAD');

      writeFileSync(path.join(directory, 'packages/topos-core/src/new.ts'), 'export {};\n');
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
      ).toEqual(['packages/topos-core/src/new.ts']);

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
      ).toEqual(['packages/topos-core/src/new.ts']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
