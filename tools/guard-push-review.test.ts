import { execFileSync, spawnSync } from 'node:child_process';
import { withoutGitRepositoryEnvironment } from './affected-tests.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import {
  codeChangedFromDiff,
  diffArgsFor,
  logArgsFor,
  mergedFileList,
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
   * **`openspec/` 不是整目录豁免。** 那里面有 62 个非文档文件——`acceptance/` 下十几个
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
    expect(diffArgsFor('abc')).toEqual(['diff', '--name-only', '--no-renames', 'abc..HEAD']);
  });

  /*
   * **`--no-renames` 不是可有可无的开关。** `git diff --name-only` 默认做重命名检测，
   * 一次改名只打印目标路径：把一个 `.ts` 搬进 `rules/` 并改名成 `.md`，diff 里就只剩
   * 一行文档——门禁放行，而那个源文件已经被删掉推上去了。实测复现过。
   */
  test('关掉重命名检测：改名要露出源路径', () => {
    expect(diffArgsFor('abc')).toContain('--no-renames');
    expect(logArgsFor('abc')).toContain('--no-renames');
  });

  /*
   * 只往前走的那一档要看**这段历史里每个提交碰过什么**：`git diff` 比两棵树，
   * 「加了又删」在它眼里等于什么都没做，而那两个提交照样会被推上远端。
   */
  test('看历史那一档问的是 log，且把提交头压成空行', () => {
    expect(logArgsFor('abc')).toEqual([
      'log',
      '--name-only',
      '--no-renames',
      // 不展开合并提交自己那一份的话，「一个合并夹带、另一个合并删掉」两条路都看不见。
      '--cc',
      '--pretty=format:',
      'abc..HEAD',
    ]);
  });

  /*
   * 两次 `--name-only` 的输出取并集，并且**去重**：`git log` 会为每个提交各打印一次
   * 同名文件，而放行说明里那个「N 个文件」是审计记录的一部分。
   */
  test('两份文件清单并成一份，去重', () => {
    expect(mergedFileList('a.md\nb.ts', 'b.ts\nc.md')).toEqual(['a.md', 'b.ts', 'c.md']);
    expect(mergedFileList('a.md\na.md', '')).toEqual(['a.md']);
    expect(mergedFileList('', '')).toEqual([]);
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

/**
 * **脚本那一半：真的跑一遍它，看退出码与它留下的那行话。**
 *
 * 纯函数那批用例守不住 IO 块——把 `process.stderr.write(notice)` 整行删掉，上面 25 条
 * 一条都不红，而门禁从此悄悄放行。而「悄悄放行的门禁等于没有门禁」正是这个脚本自己
 * 写下的理由，所以这条不变量必须有断言，不能只靠一次跑完就没了的手工实验。
 *
 * 在**临时仓库**里跑，样板与 `affected-tests.test.ts` 那条「不继承 hook 的仓库指针」
 * 一致：造真提交、把标记写进真的 `.git/`、拿真 stdin 负载喂脚本。
 */
const SCRIPT = fileURLToPath(new URL('./guard-push-review.mjs', import.meta.url));
const PUSH_PAYLOAD = JSON.stringify({ tool_input: { command: 'git push' } });

const temporaries: string[] = [];

afterEach(() => {
  for (const directory of temporaries.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

/*
 * **必须剥掉 `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE`**（`affected-tests.test.ts`
 * 那条同名守卫用例的全部要点）：钩子跑起来的时候这些变量可能指着**真实仓库**，而这份
 * 用例会 `git init` / `commit` / 写标记文件。不剥掉就会把身份、提交与 review 标记写进
 * 那个仓库，而测试报告照样一片绿。
 *
 * 顺带按住两个全局配置：签名（没有可用密钥时每次 commit 都失败）与 `core.hooksPath`
 * （指向本仓钩子时，临时仓库的每次提交都会去跑它们）。
 */
const GIT_ISOLATION = ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync('git', [...GIT_ISOLATION, ...args], {
    cwd,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  }).trim();
}

/** 一个有初始提交的临时仓库，标记已记在那次提交上。 */
function repositoryWithReview(): { root: string; marker: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'topos-review-gate-'));
  temporaries.push(root);
  git(root, 'init', '--quiet', '--initial-branch=main');
  git(root, 'config', 'user.name', 'Topos Test');
  git(root, 'config', 'user.email', 'tester@localhost');
  writeFileSync(path.join(root, 'seed.ts'), 'export {};\n');
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', '初始提交');
  const marker = path.join(git(root, 'rev-parse', '--absolute-git-dir'), 'topos-review-ok');
  writeFileSync(marker, `${git(root, 'rev-parse', 'HEAD')}\n`);
  return { root, marker };
}

function commitFile(root: string, relative: string, contents: string): void {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, contents);
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', `改 ${relative}`);
}

function runGuard(root: string): { status: number | null; stderr: string } {
  const result = spawnSync('node', [SCRIPT], {
    cwd: root,
    input: PUSH_PAYLOAD,
    encoding: 'utf8',
    env: { ...withoutGitRepositoryEnvironment(process.env), ALLOW_UNREVIEWED_PUSH: '' },
  });
  return { status: result.status, stderr: result.stderr };
}

describe('推送门禁跑起来之后', () => {
  test('只改了文档：放行，并且**留下一行说明**', () => {
    const { root } = repositoryWithReview();
    // 同一份文档跨两个提交各改一次：`git log` 会为它打印两次，不去重就会说成「2 个文件」。
    commitFile(root, 'rules/a.md', '改了规矩\n');
    commitFile(root, 'rules/a.md', '又改了一版\n');

    const { status, stderr } = runGuard(root);

    expect(status).toBe(0);
    // 留声本身就是不变量：删掉那行 stderr，纯函数用例一条都不会红。
    expect(stderr.trim().length).toBeGreaterThan(0);
    expect(stderr).toContain('沿用该次审查结论放行');
    /*
     * 「N 个文件」是这行审计记录的一部分，而 `git log` 会为每个提交各打印一次同名
     * 文件——不去重就会把一份文件说成两份。这条断言是它在脚本层唯一的守卫。
     */
    expect(stderr).toContain('1 个文件');
  });

  test('碰了代码：阻断，并说清下一步', () => {
    const { root } = repositoryWithReview();
    commitFile(root, 'packages/a/src/index.ts', 'export {};\n');

    const { status, stderr } = runGuard(root);

    expect(status).toBe(2);
    expect(stderr).toContain('--record');
  });

  /*
   * 改名那一手：源在代码目录、目标在文档目录。默认的重命名检测只会打印目标路径，
   * 于是这次改动看起来「只改了一份文档」——而源文件已经被删掉了。
   */
  test('把代码文件改名搬进文档目录：仍然阻断', () => {
    const { root } = repositoryWithReview();
    mkdirSync(path.join(root, 'rules'), { recursive: true });
    git(root, 'mv', 'seed.ts', path.join('rules', 'seed.md'));
    git(root, 'commit', '--quiet', '-m', '把代码搬进文档目录');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * **加了又删挡得住。** 两个提交连同那份文件的内容会被推上远端，而 `git diff` 比的是
   * 两棵树——在它眼里这次推送「没有任何文件变化」。这不需要刻意为之：`git revert` 一个
   * 试错提交、加了又删一份调试文件，都是这个形状。
   */
  test('先提交代码再删掉：仍然阻断', () => {
    const { root } = repositoryWithReview();
    commitFile(root, 'packages/a/src/secret.ts', 'export const token = 1;\n');
    git(root, 'rm', '--quiet', path.join('packages', 'a', 'src', 'secret.ts'));
    git(root, 'commit', '--quiet', '-m', '又删掉');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * **合并提交那一档。** `git log --name-only` 默认不展开合并提交的文件列表，于是只
   * 存在于合并提交里的改动（冲突解决时顺手带进来的那种）一个字都不打印。
   *
   * **这一条实际是树对比杀的**——夹带的文件留在了最终树里。`--cc` 守的是它的孪生档
   * （夹带之后又删掉，净变化为零），在下一条用例里；两条一起才说明白为什么两条腿都要。
   */
  test('合并提交里夹带的代码：仍然阻断', () => {
    const { root } = repositoryWithReview();
    git(root, 'checkout', '--quiet', '-b', 'side');
    commitFile(root, 'rules/side.md', '旁支的文档\n');
    git(root, 'checkout', '--quiet', '-');
    commitFile(root, 'rules/main.md', '主线的文档\n');
    // 合并本身不冲突；夹带发生在合并提交这一步（`git add -A` 顺手带进一个脏文件）。
    git(root, 'merge', '--quiet', '--no-commit', '--no-ff', 'side');
    mkdirSync(path.join(root, 'packages', 'a', 'src'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'a', 'src', 'evil.ts'), 'export const x = 1;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '--no-verify', '-m', '合并 side');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * **`--cc` 真正守的那一档：夹带进来、又在下一个合并里删掉。**
   *
   * 最终树里没有它 → 树对比看不见；它只存在于合并提交自己那份改动里 → `git log` 不加
   * `--cc` 也看不见。两条腿都瞎，只有 `--cc` 打印得出来。
   *
   * **上一条用例守不住这个**：那里夹带的文件留在了最终树里，杀它的其实是树对比——
   * 去掉 `--cc` 那条用例照样绿。独立 review 指出了这处假因果。
   */
  test('合并里夹带、下一个合并又删掉：仍然阻断', () => {
    const { root } = repositoryWithReview();
    git(root, 'checkout', '--quiet', '-b', 'side');
    commitFile(root, 'rules/b1.md', '旁支一\n');
    git(root, 'checkout', '--quiet', '-');
    commitFile(root, 'rules/m0.md', '主线一\n');

    // 第一个合并：解冲突时顺手 `git add -A` 把一份代码带了进来。
    git(root, 'merge', '--quiet', '--no-commit', '--no-ff', 'side');
    mkdirSync(path.join(root, 'packages', 'a', 'src'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'a', 'src', 'evil.ts'), 'export const x = 1;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '--no-verify', '-m', '合并一（夹带）');

    // 第二个合并：又把它删掉，于是最终树里干干净净。
    git(root, 'checkout', '--quiet', 'side');
    commitFile(root, 'rules/b2.md', '旁支二\n');
    git(root, 'checkout', '--quiet', '-');
    git(root, 'merge', '--quiet', '--no-commit', '--no-ff', 'side');
    git(root, 'rm', '--quiet', path.join('packages', 'a', 'src', 'evil.ts'));
    git(root, 'commit', '--quiet', '--no-verify', '-m', '合并二（删掉）');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * **`merge -s ours` 把一个已审的修复整个换回旧版本。**
   *
   * `--cc` 只打印「与**所有**父都不同」的文件，而这次合并的结果恰好等于某个父——于是
   * log 一个字都不说，只有树对比看得见。这条用例就是「树对比那条腿不是冗余」的证据：
   * 撤掉它，门禁会放行并打出「代码树未变」（独立 review 实测过这个回归）。
   */
  test('merge -s ours 撤销已审的修复：仍然阻断', () => {
    const { root } = repositoryWithReview();
    commitFile(root, 'packages/a/src/auth.ts', 'export const auth = "OLD";\n');
    git(root, 'checkout', '--quiet', '-b', 'side');
    // 主线把它修好，并把这一版记成「已审」。
    git(root, 'checkout', '--quiet', '-');
    commitFile(root, 'packages/a/src/auth.ts', 'export const auth = "FIXED";\n');
    const marker = path.join(git(root, 'rev-parse', '--absolute-git-dir'), 'topos-review-ok');
    writeFileSync(marker, `${git(root, 'rev-parse', 'HEAD')}\n`);
    // 旁支只改了文档，然后用 -s ours 把主线的修复整个吞掉。
    git(root, 'checkout', '--quiet', 'side');
    commitFile(root, 'rules/side.md', '旁支的文档\n');
    git(root, 'merge', '--quiet', '-s', 'ours', '--no-verify', '-m', '吞掉主线', 'main');
    git(root, 'checkout', '--quiet', 'main');
    git(root, 'merge', '--quiet', '--ff-only', 'side');

    expect(runGuard(root).status).toBe(2);
  });

  test('标记里不是一个合法 SHA：当没审过', () => {
    const { root, marker } = repositoryWithReview();
    writeFileSync(marker, 'deadbeef\n');
    commitFile(root, 'rules/a.md', '改了规矩\n');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * 标记正对着 HEAD 那一档**一个字都不该说**：那是最常见的情形（刚审完就推），
   * 每次都打一行只会把真正需要注意的那句淹掉。
   */
  test('标记正对着 HEAD：放行且不说话', () => {
    const { root } = repositoryWithReview();

    const { status, stderr } = runGuard(root);

    expect(status).toBe(0);
    expect(stderr.trim()).toBe('');
  });

  test('什么都没提交时不说「只改了文档」这种假话', () => {
    const { root } = repositoryWithReview();
    git(root, 'commit', '--quiet', '--allow-empty', '-m', '空提交');

    const { status, stderr } = runGuard(root);

    expect(status).toBe(0);
    expect(stderr).toContain('没有任何文件变化');
  });
});
