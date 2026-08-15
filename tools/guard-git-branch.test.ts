import { describe, expect, test } from 'vitest';
import { parseGitSubcommands, shouldBlock } from './guard-git-branch.mjs';

describe('Git 受保护分支门禁', () => {
  test('在 main 上 commit 被阻断', () => {
    expect(shouldBlock('git commit -m "x"', 'main')).toBeTruthy();
  });

  test('在 feature 分支上 commit 放行', () => {
    expect(shouldBlock('git commit -m "x"', 'feat/foo')).toBeNull();
  });

  test('复合命令中的 commit 也能被识别', () => {
    expect(shouldBlock('git add . && git commit -m "x"', 'main')).toBeTruthy();
  });

  test('commit --dry-run 放行', () => {
    expect(shouldBlock('git commit --dry-run', 'main')).toBeNull();
  });

  test('显式 push 到 main 被阻断', () => {
    expect(shouldBlock('git push origin main', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push origin HEAD:main', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push --force origin develop:main', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push -u origin main', 'feat/foo')).toBeTruthy();
  });

  test('main 上通过 HEAD 隐式推送也被阻断', () => {
    expect(shouldBlock('git push origin HEAD', 'main')).toBeTruthy();
  });

  test('push feature 分支放行', () => {
    expect(shouldBlock('git push origin feat/foo', 'feat/foo')).toBeNull();
    expect(shouldBlock('git push', 'feat/foo')).toBeNull();
  });

  test('批量 push 始终被阻断，避免捎带 main 或未审查引用', () => {
    expect(shouldBlock('git push --all origin', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push origin --branches', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push --mirror origin', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push --al origin', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push origin --bran', 'feat/foo')).toBeTruthy();
    expect(shouldBlock('git push --mir origin', 'feat/foo')).toBeTruthy();
  });

  test('在 main 上裸 push 被阻断', () => {
    expect(shouldBlock('git push', 'main')).toBeTruthy();
    expect(shouldBlock('git push --dry-run', 'main')).toBeNull();
  });

  test('git -C 使用目标工作树的分支判断并保留含空格路径', () => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/main worktree' ? 'main' : 'feat/foo';
    expect(
      shouldBlock('git -C "/main worktree" commit -m x', 'feat/foo', branchForGitArgs),
    ).toBeTruthy();
    expect(
      shouldBlock('git -C "/main worktree" push origin HEAD', 'feat/foo', branchForGitArgs),
    ).toBeTruthy();
  });

  test('非 git 命令不受影响', () => {
    expect(shouldBlock('pnpm test', 'main')).toBeNull();
  });

  test('跳过并保留 Git 全局选项', () => {
    expect(parseGitSubcommands('git -C "/repo path" commit -m x')).toEqual([
      { sub: 'commit', args: ['-m', 'x'], globalArgs: ['-C', '/repo path'] },
    ]);
    expect(parseGitSubcommands('git -c user.name=x push origin main')).toEqual([
      { sub: 'push', args: ['origin', 'main'], globalArgs: ['-c', 'user.name=x'] },
    ]);
  });
});
