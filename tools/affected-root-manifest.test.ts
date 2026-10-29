import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

import {
  onlyRootScriptsChanged,
  ROOT_SCRIPTS_SCOPE,
  scopeRootManifest,
} from './affected-root-manifest.mjs';
import {
  affectedWorkspaceNames,
  loadWorkspacePackages,
  runAffectedTestsForPush,
  testPlansForChanges,
  withoutGitRepositoryEnvironment,
} from './affected-tests.mjs';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

/** #347 的形状：根清单只多了一条 script，其它字段原样。 */
const before = JSON.stringify(
  {
    name: 'topos',
    private: true,
    packageManager: 'pnpm@10.0.0',
    scripts: { 'test:tools': 'pnpm --filter @topos/tools exec vitest run' },
    devDependencies: { husky: '^9.0.0' },
    pnpm: { overrides: { esbuild: '0.25.0' } },
  },
  null,
  2,
);
const withScript = (manifest: string, scripts: Record<string, string>) =>
  JSON.stringify({ ...JSON.parse(manifest), scripts }, null, 2);
const afterScriptOnly = withScript(before, {
  'test:tools': 'pnpm --filter @topos/tools exec vitest run',
  'verify:affected': 'node tools/verify-affected.mjs',
});

describe('根清单只改 scripts 时的推送范围', () => {
  test('只多一条 script 时，根清单换成脚本范围，不再触发全仓', () => {
    expect(
      scopeRootManifest(['package.json', 'tools/x.mjs'], [{ before, after: afterScriptOnly }]),
    ).toEqual([ROOT_SCRIPTS_SCOPE, 'tools/x.mjs'].sort());
  });

  test('依赖、devDependencies 或 pnpm 字段变了，照旧全仓', () => {
    const changed = (patch: Record<string, unknown>) =>
      JSON.stringify({ ...JSON.parse(afterScriptOnly), ...patch });

    expect([
      onlyRootScriptsChanged(before, changed({ dependencies: { a: '1.0.0' } })),
      onlyRootScriptsChanged(before, changed({ devDependencies: { husky: '^9.1.0' } })),
      onlyRootScriptsChanged(before, changed({ pnpm: { overrides: {} } })),
    ]).toEqual([false, false, false]);
  });

  test('JSON 坏了、读不到或没有基线时保守地全仓', () => {
    const files = ['package.json'];

    expect([
      scopeRootManifest(files, [{ before, after: '{ "scripts": ' }]),
      scopeRootManifest(files, [{ before: null, after: afterScriptOnly }]),
      scopeRootManifest(files, [{ before: '[]', after: '[]' }]),
      scopeRootManifest(files, []),
    ]).toEqual([files, files, files, files]);
  });

  test('多个待推更新里只要有一个改了依赖，就全仓', () => {
    const deps = JSON.stringify({ ...JSON.parse(afterScriptOnly), dependencies: { a: '1' } });

    expect(
      scopeRootManifest(
        ['package.json'],
        [
          { before, after: afterScriptOnly },
          { before, after: deps },
        ],
      ),
    ).toEqual(['package.json']);
  });

  test('脚本范围在推送计划里只落到 tools 的用例，不再跑 45 个包', () => {
    const workspaces = loadWorkspacePackages(repoRoot);
    const files = scopeRootManifest(['package.json'], [{ before, after: afterScriptOnly }]);
    const plans = testPlansForChanges(
      files,
      affectedWorkspaceNames(files, workspaces),
      workspaces,
      true,
    );

    expect(plans.flatMap((plan) => plan.packages)).toEqual(['@topos/tools']);
  });

  test('推送接线：真实 git 历史里只改根 scripts，计划只剩 tools 用例；改了依赖照旧全仓', () => {
    const directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'topos-root-scripts-')));
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: directory,
        encoding: 'utf8',
        env: withoutGitRepositoryEnvironment(process.env),
      }).trim();
    const write = (relative: string, content: string) => {
      mkdirSync(path.dirname(path.join(directory, relative)), { recursive: true });
      writeFileSync(path.join(directory, relative), content);
    };
    const commit = (manifest: string) => {
      write('package.json', manifest);
      git('add', '.');
      git('commit', '--quiet', '-m', '改根清单');
      return git('rev-parse', 'HEAD');
    };
    const plansFor = (head: string, base: string) =>
      runAffectedTestsForPush(
        `refs/heads/main ${head} refs/heads/main ${base}\n`,
        directory,
        'origin',
        () => undefined,
        () => undefined,
      ).plans.flatMap((plan) => plan.packages);
    try {
      git('init', '--quiet', '--initial-branch=main');
      git('config', 'user.name', 'Topos Test');
      git('config', 'user.email', 'tester@localhost');
      write('pnpm-workspace.yaml', "packages:\n  - 'tools'\n  - 'packages/*'\n");
      write('tools/package.json', JSON.stringify({ name: '@topos/tools', scripts: { test: 'x' } }));
      write(
        'packages/topos-core/package.json',
        JSON.stringify({ name: '@topos/core', scripts: { test: 'x' } }),
      );
      const base = commit(before);
      const scriptsOnly = commit(afterScriptOnly);
      const scopedPlans = plansFor(scriptsOnly, base);
      const withDependency = commit(
        JSON.stringify({ ...JSON.parse(afterScriptOnly), dependencies: { a: '1.0.0' } }),
      );

      expect({ scopedPlans, full: plansFor(withDependency, scriptsOnly).sort() }).toEqual({
        scopedPlans: ['@topos/tools'],
        full: ['@topos/core', '@topos/tools'],
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
