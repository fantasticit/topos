import { describe, expect, test } from 'vitest';
import {
  codeChangedFromDiff,
  diffArgsFor,
  codeChangedIn,
  commandHasRealPush,
  isNonCodePath,
  isRecordedSha,
  realPushCommands,
  releaseNoticeOf,
  reviewSatisfied,
  reviewStillValid,
} from './guard-push-review.mjs';

describe('推送前独立审查门禁', () => {
  test('真实 push 需要 review 门禁', () => {
    expect(commandHasRealPush('git push')).toBe(true);
    expect(commandHasRealPush('git push origin feat/foo')).toBe(true);
    expect(commandHasRealPush('git push -u origin feat/foo')).toBe(true);
    expect(commandHasRealPush('git add . && git push')).toBe(true);
  });

  test('dry-run / -n 的 push 不触发门禁', () => {
    expect(commandHasRealPush('git push --dry-run')).toBe(false);
    expect(commandHasRealPush('git push -n origin feat/foo')).toBe(false);
  });

  test('非 push 的 Git 命令不触发门禁', () => {
    expect(commandHasRealPush('git commit -m x')).toBe(false);
    expect(commandHasRealPush('git fetch origin')).toBe(false);
    expect(commandHasRealPush('pnpm test')).toBe(false);
  });

  test('跳过 Git 全局选项也能识别 push', () => {
    expect(commandHasRealPush('git -C /repo push origin feat/foo')).toBe(true);
    expect(commandHasRealPush('git -c user.name=x push')).toBe(true);
  });

  test('保留每个 push 指向工作树的 Git 全局参数', () => {
    expect(realPushCommands('git -C "/repo one" push origin feat/a')).toEqual([
      {
        sub: 'push',
        args: ['origin', 'feat/a'],
        globalArgs: ['-C', '/repo one'],
      },
    ]);
  });

  test('标记 SHA 与 HEAD 一致才算已 review', () => {
    expect(reviewSatisfied('abc123', 'abc123')).toBe(true);
  });

  test('标记缺失、不匹配或 HEAD 为空均视为未 review', () => {
    expect(reviewSatisfied('abc123', 'def456')).toBe(false);
    expect(reviewSatisfied('abc123', null)).toBe(false);
    expect(reviewSatisfied('abc123', '')).toBe(false);
    expect(reviewSatisfied(null, 'abc123')).toBe(false);
    expect(reviewSatisfied('', '')).toBe(false);
  });

  /*
   * **文档改动不该让 review 标记失效。**
   *
   * 标记此前只比 HEAD 的 SHA，于是 reviewer 提一句「这段注释写反了」、作者改完再提交，
   * 就得从头再审一轮。实测一次改动里有三轮 review 是这样烧掉的：diff 全在
   * `openspec/` 与 `rules/` 里，一行代码都没动。
   *
   * 判据因此换成「**从已 review 的那次到现在，代码路径变了没有**」。豁免集必须窄：
   * `prompts/` 下的 `.md` 是**写给模型的**，改它等于改运行时行为，一个字都不能豁免。
   */
  test('设计文档、规则与仓库根的说明文件不算代码', () => {
    expect(isNonCodePath('openspec/changes/topos-x/design.md')).toBe(true);
    expect(isNonCodePath('openspec/changes/topos-x/assets/ux-01.png')).toBe(true);
    expect(isNonCodePath('rules/git-workflow.md')).toBe(true);
    expect(isNonCodePath('CLAUDE.md')).toBe(true);
    expect(isNonCodePath('README.md')).toBe(true);
  });

  /*
   * **`openspec/` 不是整目录豁免。** 那里面有 61 个非文档文件——`acceptance/` 下十几个
   * 产出验收报告的 `.mjs`、`ui/` 里的 `.js` / `.py` / `.html`、各 change 的 `.yaml` 与
   * 基线 `.json`。改验收脚本能改验收结论，整目录放走就是把这道门禁自己的判据交出去。
   */
  test('设计目录里的可执行脚本与配置仍算代码', () => {
    expect(isNonCodePath('openspec/changes/topos-x/acceptance/run.mjs')).toBe(false);
    expect(isNonCodePath('openspec/changes/topos-x/ui/serve.py')).toBe(false);
    expect(isNonCodePath('openspec/changes/topos-x/.openspec.yaml')).toBe(false);
    expect(isNonCodePath('openspec/changes/topos-x/baseline.json')).toBe(false);
    expect(isNonCodePath('rules/anything.sh')).toBe(false);
  });

  test('源码、工具脚本与提示词一律算代码', () => {
    expect(isNonCodePath('packages/topos-core/src/loop/run.ts')).toBe(false);
    expect(isNonCodePath('tools/guard-push-review.mjs')).toBe(false);
    // 提示词是模型看得见的运行时内容，不是文档。
    expect(isNonCodePath('packages/topos-plugin-artifact/prompts/62-artifacts.md')).toBe(false);
    expect(isNonCodePath('packages/topos-app/src/assets/mark.png')).toBe(false);
    expect(isNonCodePath('packages/topos-core/test/loop/run.test.ts')).toBe(false);
  });

  /*
   * 仓库根的**配置**不是说明文件：根豁免只认 `.md` / `.txt`，锁文件与清单改了要重审。
   */
  test('仓库根的配置与锁文件算代码', () => {
    expect(isNonCodePath('package.json')).toBe(false);
    expect(isNonCodePath('pnpm-lock.yaml')).toBe(false);
    expect(isNonCodePath('.eslintrc.cjs')).toBe(false);
  });

  test('全是文档的一批改动不算动了代码', () => {
    expect(codeChangedIn(['openspec/changes/x/tasks.md', 'CLAUDE.md'])).toBe(false);
    expect(codeChangedIn([])).toBe(false);
  });

  test('只要有一个代码文件就算动了代码', () => {
    expect(codeChangedIn(['openspec/changes/x/tasks.md', 'tools/a.mjs'])).toBe(true);
  });

  /*
   * **「判定不了就当没审过」这条不变量的产生侧也要有人守。**
   *
   * 它此前只锁在消费侧（`reviewStillValid`）：把这个函数写成「问不出来就回 false」——
   * 也就是判定不了直接放行——消费侧那几条用例一条都不会红。实测过。
   */
  test('问不出来时原样交出 null，不塌成「没变」', () => {
    expect(codeChangedFromDiff(null)).toBe(null);
  });

  test('空 diff 是「没碰代码」，一行文档也是', () => {
    expect(codeChangedFromDiff('')).toBe(false);
    expect(codeChangedFromDiff('openspec/changes/x/design.md\nrules/a.md')).toBe(false);
  });

  test('diff 里有一个代码文件就算碰了代码', () => {
    expect(codeChangedFromDiff('openspec/changes/x/acceptance/run.mjs')).toBe(true);
  });

  /*
   * 标记文件被截断或写坏时，不该把那串东西原样拼进 `git diff` 的 argv 由 git 去解释。
   */
  test('只有 40 位十六进制才算一条能用的记录', () => {
    expect(isRecordedSha('a'.repeat(40))).toBe(true);
    expect(isRecordedSha('deadbeef')).toBe(false);
    expect(isRecordedSha(`${'a'.repeat(39)}Z`)).toBe(false);
    expect(isRecordedSha('')).toBe(false);
    expect(isRecordedSha(null)).toBe(false);
  });

  /*
   * **放行的那句话不能说谎。** 「什么都没改」与「只改了文档」是两件事，此前共用一句
   * 「只改了设计文档与规则」——`commit --amend` 只改消息时打出来的就是假话。
   */
  test('放行说明区分「没有变化」与「只改了文档」', () => {
    expect(releaseNoticeOf('abc', [])).toContain('没有任何文件变化');
    expect(releaseNoticeOf('abc', ['rules/a.md'])).toContain('只改了设计文档与规则');
    expect(releaseNoticeOf('abc', ['rules/a.md'])).toContain('1 个文件');
    // 说明里必须点出是哪一次审查放的行，否则事后查不出是谁。
    expect(releaseNoticeOf('abc', [])).toContain('abc');
  });

  /*
   * 三点会把上游改动一起算进来（rebase 后更松），方向写反则恒为空（永远放行）——
   * 两个都是错了不报错的形态。
   */
  test('问的是「标记..HEAD」这两点，方向不能反', () => {
    expect(diffArgsFor('abc')).toEqual(['diff', '--name-only', 'abc..HEAD']);
  });

  test('标记与 HEAD 一致时无需再问代码变没变', () => {
    expect(reviewStillValid('abc', 'abc', () => true)).toBe(true);
  });

  test('HEAD 变了但代码没变：仍然算已 review', () => {
    expect(reviewStillValid('def', 'abc', () => false)).toBe(true);
  });

  test('HEAD 变了且代码变了：必须重新 review', () => {
    expect(reviewStillValid('def', 'abc', () => true)).toBe(false);
  });

  /*
   * **答不上来就当没审过。** rebase / 标记指向的提交已被回收时，`git diff` 问不出结果——
   * 这时放行等于让一次真实的代码改动溜过去，而那正是这道门禁存在的全部理由。
   */
  test('判定不了代码变没变时，保守地要求重新 review', () => {
    expect(reviewStillValid('def', 'abc', () => null)).toBe(false);
  });

  test('没有标记时不看代码，直接要求 review', () => {
    expect(reviewStillValid('def', null, () => false)).toBe(false);
  });
});
