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

  /*
   * ## 前导的 `cd` 与 `-C` 是同一件事
   *
   * 本仓强制每项工作独占 worktree（rules/git-workflow.md），而 `cd <worktree> && git commit`
   * 是那个工作流下最自然的写法。此前它整个是盲区：钩子进程的 cwd 是项目根，于是
   * `gitBranch()` 读到的永远是主仓库的分支，`cd` 到哪儿完全不影响判定。
   *
   * **两个方向都错，而其中一个是真的洞**：
   *
   *  - 在主仓库（main）上 `cd <feature worktree> && git commit` —— 误拦一次合法提交；
   *  - 在 feature worktree 上 `cd <主仓库> && git commit` —— **放行一次 main 上的提交**，
   *    而拦住它正是这道门禁存在的唯一理由。
   *
   * 修法是把前导的 `cd` 当作隐含的 `-C`：判定那一层（`shouldBlock`）一个字都不用改，
   * 它本来就会对非空的 `globalArgs` 去问目标仓库的分支。
   */
  test('前导 cd 当作隐含的 -C：worktree 里的 commit 按那棵树的分支判', () => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/wt/feature' ? 'fix/foo' : 'main';

    expect(shouldBlock('cd /wt/feature && git commit -m x', 'main', branchForGitArgs)).toBeNull();
  });

  test('反过来才是那个洞：从 worktree 里 cd 回主仓库提交，照样拦得住', () => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/repo' ? 'main' : 'fix/foo';

    expect(shouldBlock('cd /repo && git commit -m x', 'fix/foo', branchForGitArgs)).toBeTruthy();
    expect(
      shouldBlock('cd /repo && git push origin HEAD', 'fix/foo', branchForGitArgs),
    ).toBeTruthy();
  });

  test('显式 -C 压过前导 cd——写出来的那个才是它真正要操作的仓库', () => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/repo' ? 'main' : 'fix/foo';

    expect(
      shouldBlock('cd /wt/feature && git -C /repo commit -m x', 'fix/foo', branchForGitArgs),
    ).toBeTruthy();
  });

  test('cd 只对它后面的命令生效，不追溯到前面那条', () => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/repo' ? 'main' : 'fix/foo';

    // 前一条在当前目录跑，后一条才在 /repo 下——两条各按各的仓库判。
    expect(parseGitSubcommands('git commit -m a && cd /repo && git commit -m b')).toEqual([
      { sub: 'commit', args: ['-m', 'a'], globalArgs: [] },
      { sub: 'commit', args: ['-m', 'b'], globalArgs: ['-C', '/repo'] },
    ]);
    expect(
      shouldBlock('git commit -m a && cd /repo && git commit -m b', 'fix/foo', branchForGitArgs),
    ).toBeTruthy();
  });

  test('含空格的 cd 路径原样保留', () => {
    expect(parseGitSubcommands('cd "/my worktree" && git commit -m x')).toEqual([
      { sub: 'commit', args: ['-m', 'x'], globalArgs: ['-C', '/my worktree'] },
    ]);
  });

  /**
   * `cd` 不带参数是"回 home"，`cd -` 是"回上一个目录"。两者指向哪儿都不是这段静态
   * 分析答得出的，**那就当作不知道**——落回当前分支这条既有判据，而不是拿一个瞎猜的
   * 路径去问分支。猜错的方向可能是放行，而这道门禁不该在猜。
   */
  test('cd 不带参数或 cd - 时不装作知道去了哪儿', () => {
    expect(parseGitSubcommands('cd && git commit -m x')).toEqual([
      { sub: 'commit', args: ['-m', 'x'], globalArgs: [] },
    ]);
    expect(parseGitSubcommands('cd - && git commit -m x')).toEqual([
      { sub: 'commit', args: ['-m', 'x'], globalArgs: [] },
    ]);
    expect(shouldBlock('cd && git commit -m x', 'main')).toBeTruthy();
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
