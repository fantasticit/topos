import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { basicFilesForPush, runBasicChecksForPush } from './push-basic-checks.mjs';
import {
  scrubGitRepositoryEnvironment,
  withoutGitRepositoryEnvironment,
} from './affected-tests.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const directories: string[] = [];
const env = withoutGitRepositoryEnvironment(process.env);
function git(dir: string, ...args: string[]) {
  return execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
}
function put(dir: string, file: string, text: string) {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
}
function commit(dir: string) {
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', '测试提交');
  return git(dir, 'rev-parse', 'HEAD');
}
function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), 'topos-basic-'));
  directories.push(dir);
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', '测试');
  git(dir, 'config', 'user.email', 'test@localhost');
  git(dir, 'config', 'core.autocrlf', 'false');
  put(dir, '.gitignore', 'node_modules/\n');
  put(
    dir,
    '.eslintrc.cjs',
    'module.exports = { root: true, parserOptions: { ecmaVersion: 2022 }, rules: { "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }] } };\n',
  );
  put(dir, 'entry.js', 'void 0;\n');
  const base = commit(dir);
  git(dir, 'update-ref', 'refs/remotes/origin/main', base);
  return { dir, base };
}
function input(head: string, before: string) {
  return `refs/heads/feature ${head} refs/heads/feature ${before}\n`;
}
afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('读取超过 1 MiB 的 Git 文件清单时保留全部路径', () => {
  const { dir, base } = fixture();
  const blob = git(dir, 'rev-parse', `${base}:entry.js`);
  const files = Array.from(
    { length: 5200 },
    (_, i) => `entry-${String(i).padStart(4, '0')}-${'a'.repeat(220)}.txt`,
  );
  const tree = execFileSync('git', ['mktree'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    input: files.map((file) => `100644 blob ${blob}\t${file}\n`).join(''),
  }).trim();

  const rootTree = execFileSync('git', ['mktree'], {
    cwd: dir,
    env,
    encoding: 'utf8',
    input: `${git(dir, 'ls-tree', base)}\n040000 tree ${tree}\tarchive\n`,
  }).trim();
  const wideBase = git(dir, 'commit-tree', rootTree, '-p', base, '-m', '大文件树');
  git(dir, 'sparse-checkout', 'init', '--cone');
  git(dir, 'checkout', '--detach', wideBase);
  git(dir, 'update-ref', 'refs/remotes/origin/main', wideBase);

  put(dir, 'entry.js', 'void 1;\n');
  const head = commit(dir);
  expect(basicFilesForPush(input(head, wideBase), dir, 'origin')).toEqual(['entry.js']);
});

it('后续只推文档也检查整个 PR 中已推过的源文件，排除删除和第三方资产', () => {
  const { dir, base } = fixture();
  put(dir, 'entry.js', 'void 1;\n');
  put(dir, 'removed.js', 'void 0;\n');
  const previous = commit(dir);
  git(dir, 'rm', 'removed.js');
  put(dir, 'README.md', '# 检查\n');
  put(dir, 'packages/topos-experts/assets/vendor.js', 'unformatted');
  put(dir, 'control/bin/sumi.cjs', 'generated');
  const head = commit(dir);
  const files = basicFilesForPush(input(head, previous), dir, 'origin');
  expect(files).toEqual(['README.md', 'entry.js']);
  expect(git(dir, 'merge-base', head, 'origin/main')).toBe(base);
});

it('检查参数保留空格和 shell 字符，基础检查失败后不继续执行格式检查', () => {
  const { dir, base } = fixture();
  put(dir, 'source & data.js', 'void 1;\n');
  const head = commit(dir);
  const calls: string[][] = [];
  expect(() =>
    runBasicChecksForPush(
      input(head, base),
      dir,
      'origin',
      (_root, args) => {
        calls.push(args);
        throw new Error('LINT_FAILED');
      },
      () => undefined,
    ),
  ).toThrow('LINT_FAILED');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('source & data.js');
  expect(calls[0]).toContain('--max-warnings=0');
});

it('lint 后执行只读格式检查，删除文件不会触发空参数全仓扫描', () => {
  const { dir, base } = fixture();
  put(dir, 'entry.js', 'void 1;\n');
  const changed = commit(dir);
  const calls: string[][] = [];
  runBasicChecksForPush(
    input(changed, base),
    dir,
    'origin',
    (_root, args) => calls.push(args),
    () => undefined,
  );
  expect(calls.map((args) => args[0])).toEqual([
    'eslint/bin/eslint.js',
    'prettier/bin/prettier.cjs',
  ]);
  expect(calls[1]).toContain('--check');
  git(dir, 'rm', 'entry.js');
  const removed = commit(dir);
  calls.length = 0;
  runBasicChecksForPush(
    input(removed, changed),
    dir,
    'origin',
    (_root, args) => calls.push(args),
    () => undefined,
  );
  expect(calls).toEqual([]);
});

it('真实格式失败也在枚举昂贵测试之前停止，且不会修改文件', () => {
  const { dir, base } = fixture();
  put(dir, 'entry.js', 'void 1;\n');
  put(dir, 'data.json', '{"value":1}');
  const head = commit(dir);
  mkdirSync(path.join(dir, 'node_modules'));
  symlinkSync(
    path.join(root, 'node_modules/eslint'),
    path.join(dir, 'node_modules/eslint'),
    'junction',
  );
  symlinkSync(
    path.join(root, 'node_modules/prettier'),
    path.join(dir, 'node_modules/prettier'),
    'junction',
  );
  const result = spawnSync(process.execPath, [path.join(root, 'tools/pre-push.mjs'), 'origin'], {
    cwd: dir,
    env,
    input: input(head, base),
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toContain('prettier/bin/prettier.cjs');
  expect(readFileSync(path.join(dir, 'data.json'), 'utf8')).toBe('{"value":1}');
  expect(git(dir, 'status', '--porcelain')).toBe('');
});

it('产品 CSS 进入样式 lint，UX 初稿 CSS 仅检查格式', () => {
  const { dir, base } = fixture();
  const appCss = 'packages/topos-app/src/view.css';
  const draftCss = 'openspec/changes/topos-sample/ui/styles.css';
  put(dir, appCss, '.view { display: flex; }\n');
  put(dir, draftCss, '.view { display: flex; }\n');
  const head = commit(dir);
  const calls: string[][] = [];
  runBasicChecksForPush(
    input(head, base),
    dir,
    'origin',
    (_root, args) => calls.push(args),
    () => undefined,
  );
  expect(calls[0]).toContain(appCss);
  expect(calls[0]).not.toContain(draftCss);
  expect(calls[1]).toEqual(expect.arrayContaining([appCss, draftCss]));
});

it('两边均未超限但 rebase 自动合并成 517 行，真实入口在构建前阻断', () => {
  const { dir } = fixture();
  const body = Array.from({ length: 477 }, (_, i) => `void ${i};\n`).join('');
  put(dir, 'entry.js', body);
  const base = commit(dir);
  git(dir, 'checkout', '-qb', 'feature');
  put(dir, 'entry.js', 'void 1000;\n'.repeat(20) + body);
  commit(dir);
  git(dir, 'checkout', '-qb', 'central', base);
  put(dir, 'entry.js', body + 'void 2000;\n'.repeat(20));
  const central = commit(dir);
  git(dir, 'update-ref', 'refs/remotes/origin/main', central);
  git(dir, 'checkout', 'feature');
  git(dir, 'rebase', 'origin/main');
  const combined = 'void 1000;\n'.repeat(20) + body + 'void 2000;\n'.repeat(20);
  const head = git(dir, 'rev-parse', 'HEAD');
  mkdirSync(path.join(dir, 'node_modules'));
  symlinkSync(
    path.join(root, 'node_modules/eslint'),
    path.join(dir, 'node_modules/eslint'),
    'junction',
  );
  const result = spawnSync(process.execPath, [path.join(root, 'tools/pre-push.mjs'), 'origin'], {
    cwd: dir,
    env,
    input: input(head, base),
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stdout + result.stderr).toContain('max-lines');
  expect(result.stdout + result.stderr).not.toContain('pnpm 无法枚举工作区');
  expect(git(dir, 'status', '--porcelain')).toBe('');
  expect(readFileSync(path.join(dir, 'entry.js'), 'utf8')).toBe(combined);
});

/*
 * pre-push 在钩子里运行，`GIT_DIR` 等指向主仓库；门禁入口原地剥掉它们，构建与测试子进程才不会
 * 把合成仓库的 `git init` / `git config` 落到主仓库上（实测曾把主仓库改成 core.bare=true）。
 */
it('门禁入口原地剥掉钩子导出的仓库环境，子进程拿不到主仓库的 GIT_DIR', () => {
  const decoy = mkdtempSync(path.join(tmpdir(), 'topos-git-env-'));
  directories.push(decoy);
  git(decoy, 'init', '--quiet');
  const environment: Record<string, string | undefined> = {
    ...env,
    GIT_DIR: path.join(decoy, '.git'),
    GIT_WORK_TREE: decoy,
    GIT_INDEX_FILE: path.join(decoy, '.git', 'index'),
    KEEP_ME: 'yes',
  };
  scrubGitRepositoryEnvironment(environment);
  const synthetic = mkdtempSync(path.join(tmpdir(), 'topos-git-synthetic-'));
  directories.push(synthetic);
  execFileSync('git', ['init', '--quiet'], { cwd: synthetic, env: environment });
  expect(environment.GIT_DIR).toBeUndefined();
  expect(environment.KEEP_ME).toBe('yes');
  // 合成仓库落在自己的目录里，诱饵仓库的配置一个字节不动。
  expect(git(decoy, 'config', '--get', 'core.bare')).toBe('false');
  expect(git(synthetic, 'rev-parse', '--show-toplevel')).toBe(
    execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: synthetic,
      env,
      encoding: 'utf8',
    }).trim(),
  );
});
