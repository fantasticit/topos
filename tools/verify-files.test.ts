import { describe, expect, test } from 'vitest';

import { eslintCliFor, groupByWorkspaceRoot } from './verify-files.mjs';

/**
 * **被校验的文件不一定在这个脚本所在的仓库里。**
 *
 * CLAUDE.md 要求每项任务用独占 worktree，而 worktree 就落在 `.claude/worktrees/` 下
 * ——也就是主仓的**子目录**。钩子由 `$CLAUDE_PROJECT_DIR` 定位，那个变量指向主仓，
 * 于是本脚本此前把 worktree 里的绝对路径按主仓削成相对路径，得到
 * `.claude/worktrees/<名字>/packages/…`，再交给主仓 cwd 下的 ESLint。
 *
 * `.claude/` 是 ESLint 默认忽略的目录，于是它报一条**没有任何内容的 warning**
 * （`File ignored by default`），而 `--max-warnings=0` 让整次校验失败。症状是每个
 * worktree 里的每一次编辑都被回灌一条查不出原因的 lint 失败——**这个仓的标准工作流
 * 会百分之百撞上它**。
 *
 * 修法：cwd 取**被校验文件自己所在的那个工作区根**，不是脚本所在的那个。每个
 * worktree 自带 `node_modules` 与配置，本来就是一个完整的工作区。
 */
const MAIN = '/repo';
const WORKTREE = '/repo/.claude/worktrees/feature';

/** 只有这两处摆着 `pnpm-workspace.yaml`——判据就是它。 */
const exists = (path: string): boolean =>
  path === `${MAIN}/pnpm-workspace.yaml` || path === `${WORKTREE}/pnpm-workspace.yaml`;

describe('按工作区根分组', () => {
  test('worktree 里的文件归到那个 worktree，不归主仓', () => {
    const groups = groupByWorkspaceRoot([`${WORKTREE}/packages/a/src/x.ts`], MAIN, { exists });

    expect(groups).toEqual([{ root: WORKTREE, files: ['packages/a/src/x.ts'] }]);
  });

  test('主仓里的文件仍然归主仓', () => {
    const groups = groupByWorkspaceRoot([`${MAIN}/packages/b/src/y.ts`], MAIN, { exists });

    expect(groups).toEqual([{ root: MAIN, files: ['packages/b/src/y.ts'] }]);
  });

  test('相对路径按传入的根解析——`git status` 交出来的就是这种', () => {
    const groups = groupByWorkspaceRoot(['packages/b/src/y.ts'], MAIN, { exists });

    expect(groups).toEqual([{ root: MAIN, files: ['packages/b/src/y.ts'] }]);
  });

  test('跨两个根的一批文件分成两组，各自带着自己的根', () => {
    const groups = groupByWorkspaceRoot(
      [`${MAIN}/packages/b/src/y.ts`, `${WORKTREE}/packages/a/src/x.ts`],
      MAIN,
      { exists },
    );

    expect(groups).toEqual([
      { root: MAIN, files: ['packages/b/src/y.ts'] },
      { root: WORKTREE, files: ['packages/a/src/x.ts'] },
    ]);
  });

  test('同一个根下的多个文件合成一组，不重复起 ESLint', () => {
    const groups = groupByWorkspaceRoot(
      [`${WORKTREE}/packages/a/src/x.ts`, `${WORKTREE}/packages/a/src/z.ts`],
      MAIN,
      { exists },
    );

    expect(groups).toEqual([
      { root: WORKTREE, files: ['packages/a/src/x.ts', 'packages/a/src/z.ts'] },
    ]);
  });

  test('还没装依赖的工作区交不出 ESLint——不借别处那一份', () => {
    /*
     * **借用会给假绿。** 实测：在没装依赖的 worktree 里放一份只有
     * `expect(1).toBeDefined()` 的测试，借主仓的 ESLint 跑，`topos/no-weak-test`
     * 一声不吭、退出码 0——自定义规则插件要从 cwd 那侧的 `node_modules` 解析，
     * 那里什么都没有，整张规则表静默失效。
     *
     * 声称校验过、其实一条规则都没跑，比直接失败坏得多：失败会有人去修，假绿不会。
     */
    const onlyMainHasEslint = (path: string): boolean =>
      path === `${MAIN}/node_modules/eslint/bin/eslint.js`;

    expect(eslintCliFor(WORKTREE, { exists: onlyMainHasEslint })).toEqual({ cli: undefined });
  });

  test('装了依赖的工作区用自己那份', () => {
    const bothHaveEslint = (path: string): boolean =>
      path.endsWith('/node_modules/eslint/bin/eslint.js');

    expect(eslintCliFor(WORKTREE, { exists: bothHaveEslint })).toEqual({
      cli: `${WORKTREE}/node_modules/eslint/bin/eslint.js`,
    });
  });

  test('哪个祖先都没有工作区标记时，退回传入的那个根', () => {
    /*
     * 退回而不是丢弃：丢弃等于**静默不校验**，而这个脚本的全部职责就是校验。
     * 退回之后最坏的结果是 ESLint 自己报"这个文件我管不着"，那是一句看得见的话。
     */
    const groups = groupByWorkspaceRoot(['/elsewhere/x.ts'], MAIN, { exists });

    expect(groups).toEqual([{ root: MAIN, files: ['/elsewhere/x.ts'] }]);
  });
});
