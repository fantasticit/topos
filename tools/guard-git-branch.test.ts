import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
   * 本仓强制每项工作独占 worktree（control/rules/git-workflow.md），而 `cd <worktree> && git commit`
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
  /*
   * ## 一次算不出来的移动，要把已知位置**作废**
   *
   * 独立评审实跑出来的第二轮绕过：`cdTarget` 把「这不是 cd」与「这是一个我算不出来的
   * cd」合成了同一个返回值 `null`，而 `parseGitSubcommands` 对 `null` 的处置是**保留
   * 上一次的 cwd**。于是：
   *
   *   cd /feature && cd ..     && git commit   → 注入 -C /feature → 放行
   *   cd /feature && cd $HOME  && git commit   → 同上
   *   cd /feature && cd ~      && git commit   → 同上
   *
   * shell 老老实实走到第二个目录（主仓库，在 main 上）提交，而门禁看到的是第一个目录
   * 的分支。这是上一轮那个 bug 的**同一个机理换了个入口**，而且更自然——
   * `cd <worktree> && cd .. && git commit` 是人手上真会敲的东西。
   *
   * 正确处置：算不出来的 `cd` 把已知位置清掉，判据落回当前分支。**"不知道在哪"必须
   * 覆盖掉"刚才在哪"**，而不是沿用一个已经过期的答案。
   */
  test.each([
    ['cd /feature && cd .. && git commit -m x', '相对路径'],
    ['cd /feature && cd $HOME && git commit -m x', '变量'],
    ['cd /feature && cd ~ && git commit -m x', '波浪号'],
    ['cd /feature && cd "$(pwd)" && git commit -m x', '命令替换'],
    ['cd /feature && cd relative && git commit -m x', '相对路径'],
  ])('先 cd 到算得出来的、再 cd 到算不出来的：不许沿用前一个（%s）', (command) => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/feature' ? 'fix/foo' : 'main';

    // 已知位置被作废，因此不注入任何 -C，判据落回当前分支（main）→ 拦。
    expect(parseGitSubcommands(command)[0]?.globalArgs).toEqual([]);
    expect(shouldBlock(command, 'main', branchForGitArgs)).toBeTruthy();
  });

  test('连着两个算得出来的 cd：以最后那个为准', () => {
    const branchForGitArgs = (globalArgs: string[]) =>
      globalArgs.join('|') === '-C|/repo' ? 'main' : 'fix/foo';

    expect(
      shouldBlock('cd /feature && cd /repo && git commit -m x', 'fix/foo', branchForGitArgs),
    ).toBeTruthy();
  });

  test('cd 不带参数或 cd - 时不装作知道去了哪儿', () => {
    expect(parseGitSubcommands('cd && git commit -m x')).toEqual([
      { sub: 'commit', args: ['-m', 'x'], globalArgs: [] },
    ]);
    expect(parseGitSubcommands('cd - && git commit -m x')).toEqual([
      { sub: 'commit', args: ['-m', 'x'], globalArgs: [] },
    ]);
    expect(shouldBlock('cd && git commit -m x', 'main')).toBeTruthy();
  });

  /*
   * ## 「不该在猜」这条纪律，要执行到底
   *
   * 独立评审在 main 上实跑出来的回归：把前导 `cd` 注入成 `-C` 之后，`cd ~`、`cd $HOME`、
   * `cd "$(pwd)"`、`cd ..`、`cd /不存在的目录` **五种全部从拦截变成了放行**。
   *
   * 机理是两条各自无害的判断叠在一起：`tokenizeShell` 不做变量展开也不做 `~` 展开，
   * 于是注入下去的是字面量；而 `shouldBlock` 里「`globalArgs` 非空就问目标仓库」这条，
   * 在 `branchForGitArgs` 解析失败返回 `null` 时会落到 `null !== 'main'` ——**放行**。
   * 这条路以前只有调用方显式写 `-C` 才够得到，注入之后每一个 `cd` 都够得到。
   *
   * 最坏的形态是 `cd "$PWD" && git commit -m x`：shell 老实 cd 回当前仓库、提交到 main，
   * 而门禁看到的是字面量 `$PWD`、解析失败、放行。**它不长得像绕过**，比 `--no-verify`
   * 隐蔽得多。
   *
   * 两道修法缺一不可，下面两组用例各守一道。
   */
  test.each([
    ['cd ~ && git commit -m x', '波浪号没展开'],
    ['cd $HOME && git commit -m x', '变量没展开'],
    ['cd "$(pwd)" && git commit -m x', '命令替换没求值'],
    ['cd .. && git commit -m x', '相对路径，相对于谁不确定'],
    ['cd packages && git commit -m x', '相对路径，同上'],
  ])('猜不出去了哪儿就不猜：%s（%s）', (command) => {
    // 解析得出的路径才注入。这几种一律不注入，于是判据落回当前分支。
    expect(parseGitSubcommands(command)[0]?.globalArgs).toEqual([]);
    expect(shouldBlock(command, 'main')).toBeTruthy();
  });

  /**
   * **解析不出目标仓库时落回当前分支，不许落到"那就不是 main"。**
   *
   * 这是上面那条回归真正的放大器：注入把一条冷门路径变成了每次都走的路径。落回当前分支
   * 等于恢复到"压根不认 `cd`"的行为——**不比改动前松**，而这正是一道安全门禁在拿不准时
   * 该有的方向。
   */
  test('目标仓库的分支解析不出来时，落回当前分支', () => {
    const unresolvable = () => null;

    expect(shouldBlock('git -C /gone commit -m x', 'main', unresolvable)).toBeTruthy();
    expect(shouldBlock('git -C /gone commit -m x', 'fix/foo', unresolvable)).toBeNull();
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

describe('Git 守卫的工具事件入口', () => {
  test.each([
    ['guard-git-branch.mjs', 'git push origin main', 2],
    ['guard-push-review.mjs', 'git push origin --all', 2],
  ] as const)('%s 按工具事件判断是否拦截命令', (script, command, denied) => {
    const entry = fileURLToPath(new URL(script, import.meta.url));
    const cwd = mkdtempSync(join(tmpdir(), 'topos-guard-event-'));
    try {
      execFileSync('git', ['init', '--quiet', '--initial-branch=main'], { cwd });
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Topos Test',
          '-c',
          'user.email=tester@localhost',
          'commit',
          '--allow-empty',
          '--quiet',
          '-m',
          '初始化',
        ],
        { cwd },
      );
      for (const [tool, text, expected] of [
        [
          'apply_patch',
          `*** Begin Patch\n*** Add File: example.md\n+ ${command}\n*** End Patch`,
          0,
        ],
        ['Bash', command, denied],
        ['Shell', command, denied],
        [undefined, command, denied],
        [null, command, denied],
      ] as const) {
        const result = spawnSync(process.execPath, [entry], {
          cwd,
          input: JSON.stringify({ tool_name: tool, tool_input: { command: text } }),
          encoding: 'utf8',
        });
        expect(result.status, result.stderr).toBe(expected);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
