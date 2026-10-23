import { execFileSync, spawnSync } from 'node:child_process';
import { withoutGitRepositoryEnvironment } from './affected-tests.mjs';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import {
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
   * `openspec/` 与 `control/rules/` 里，一行代码都没动。
   *
   * 判据因此换成「**从已 review 的那次到现在，代码路径变了没有**」。豁免集必须窄：
   * `prompts/` 下的 `.md` 是**写给模型的**，改它等于改运行时行为，一个字都不能豁免。
   */
  test('设计文档、规则与仓库根的说明文件不算代码', () => {
    expect(isNonCodePath('openspec/changes/topos-x/design.md')).toBe(true);
    expect(isNonCodePath('openspec/changes/topos-x/assets/ux-01.png')).toBe(true);
    expect(isNonCodePath('control/rules/git-workflow.md')).toBe(true);
    expect(isNonCodePath('CLAUDE.md')).toBe(true);
    expect(isNonCodePath('README.md')).toBe(true);
  });

  /*
   * **`openspec/` 不是整目录豁免。** 那里面有几十个非文档文件——`acceptance/` 下十几个
   * 产出验收报告的 `.mjs`、`ui/` 里的 `.js` / `.py` / `.html`、各 change 的 `.yaml` 与
   * 基线 `.json`。改验收脚本能改验收结论，整目录放走就是把这道门禁自己的判据交出去。
   */
  test('设计目录里的可执行脚本与配置仍算代码', () => {
    expect(isNonCodePath('openspec/changes/topos-x/acceptance/run.mjs')).toBe(false);
    expect(isNonCodePath('openspec/changes/topos-x/ui/serve.py')).toBe(false);
    expect(isNonCodePath('openspec/changes/topos-x/.openspec.yaml')).toBe(false);
    expect(isNonCodePath('openspec/changes/topos-x/baseline.json')).toBe(false);
    expect(isNonCodePath('control/rules/anything.sh')).toBe(false);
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
   * **「判定不了就当没审过」这条不变量在两侧各有守卫。**
   *
   * 产生侧是 `changedFilesSince`（实践中两档 `null`：标记非祖先、标记非法；`git diff`
   * 自己答不上来那一条很少走到但并非不可达，处置相同），消费侧是
   * `reviewStillValid` 的 `=== false`。把任一侧放宽都会红：产生侧由「改写到标记本身之后
   * ……阻断」那条端到端用例钉着，消费侧由 `reviewStillValid` 自己那几条。
   */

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
    expect(releaseNoticeOf('abc', ['control/rules/a.md'])).toContain('只改了设计文档与规则');
    expect(releaseNoticeOf('abc', ['control/rules/a.md'])).toContain('1 个文件');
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
   * 一次改名只打印目标路径：把一个 `.ts` 搬进 `control/rules/` 并改名成 `.md`，diff 里就只剩
   * 一行文档——门禁放行，而那个源文件已经被删掉推上去了。实测复现过。
   */
  test('关掉重命名检测：改名要露出源路径', () => {
    expect(diffArgsFor('abc')).toContain('--no-renames');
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
 * 纯函数那批用例守不住 IO 块——把 `process.stderr.write(notice)` 整行删掉，上面那批纯函数用例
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
    // 同一份文档跨两个提交各改一次：树对比只会列它一次。
    commitFile(root, 'control/rules/a.md', '改了规矩\n');
    commitFile(root, 'control/rules/a.md', '又改了一版\n');

    const { status, stderr } = runGuard(root);

    expect(status).toBe(0);
    // 留声本身就是不变量：删掉那行 stderr，纯函数用例一条都不会红。
    expect(stderr.trim().length).toBeGreaterThan(0);
    expect(stderr).toContain('沿用该次审查结论放行');
    // 「N 个文件」是这行审计记录的一部分，这条断言是它在脚本层唯一的守卫。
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
    mkdirSync(path.join(root, 'control', 'rules'), { recursive: true });
    git(root, 'mv', 'seed.ts', path.join('control', 'rules', 'seed.md'));
    git(root, 'commit', '--quiet', '-m', '把代码搬进文档目录');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * **这两档现在放行——简化换来的代价，如实钉成用例。**
   *
   * 「加了又删」与「合并里夹带、下一个合并又删掉」的共同点：内容只在中间提交里，
   * `HEAD` 的树里没有，而判据只比两棵树。此前靠 `git log` 腿与 `--cc` 挡住，但那两块
   * 连同并集，正是九轮 review 里四个「修一个洞、开一个新洞」的来源
   * （对照表见 `openspec/changes/topos-review-gate-simplify/proposal.md`）。
   *
   * **两档各写一份，不是只写进文档**：这样哪天判据变回去、某一档跟着变，会有人知道。
   * 第一版只写了线性那一条，却在三处文档里宣称「各有用例钉着」——独立 review 用反向
   * 变异实测揭穿：把 `git log --cc` 腿加回来，31 条里只红线性那一条。
   */
  test('先提交代码再删掉：放行（简化后的已知代价）', () => {
    const { root } = repositoryWithReview();
    commitFile(root, 'packages/a/src/secret.ts', 'export const token = 1;\n');
    git(root, 'rm', '--quiet', path.join('packages', 'a', 'src', 'secret.ts'));
    git(root, 'commit', '--quiet', '--no-verify', '-m', '又删掉');

    expect(runGuard(root).status).toBe(0);
  });

  /*
   * **第二档：夹带进来、又在下一个合并里删掉。**
   *
   * main 上这条是 `--cc` 唯一真正守着的那一档（树对比与不加 `--cc` 的 `git log` 两条腿
   * 都瞎），期望是阻断；简化之后它跟着「加了又删」一起变成放行。
   *
   * **它必须与上一条各写一份，不能只写进已知口子**：反向变异（把 main 的 `git log --cc`
   * 腿并集加回 `changedFilesSince`）只会红上面那条线性用例——独立 review 实测，而当时
   * 文档三处都宣称「两档各有用例钉着」。
   */
  test('合并里夹带、下一个合并又删掉：放行（简化后的已知代价）', () => {
    const { root } = repositoryWithReview();
    git(root, 'checkout', '--quiet', '-b', 'side');
    commitFile(root, 'control/rules/b1.md', '旁支一\n');
    git(root, 'checkout', '--quiet', '-');
    commitFile(root, 'control/rules/m0.md', '主线一\n');

    // 第一个合并：解冲突时顺手 `git add -A` 把一份代码带了进来。
    git(root, 'merge', '--quiet', '--no-commit', '--no-ff', 'side');
    mkdirSync(path.join(root, 'packages', 'a', 'src'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'a', 'src', 'evil.ts'), 'export const x = 1;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '--no-verify', '-m', '合并一（夹带）');

    // 第二个合并：又把它删掉，于是最终树里干干净净。
    git(root, 'checkout', '--quiet', 'side');
    commitFile(root, 'control/rules/b2.md', '旁支二\n');
    git(root, 'checkout', '--quiet', '-');
    git(root, 'merge', '--quiet', '--no-commit', '--no-ff', 'side');
    git(root, 'rm', '--quiet', path.join('packages', 'a', 'src', 'evil.ts'));
    git(root, 'commit', '--quiet', '--no-verify', '-m', '合并二（删掉）');

    expect(runGuard(root).status).toBe(0);
  });

  /*
   * **夹带留在树里的那一档仍然阻断**：树对比看得见它。与上一条的区别只在「有没有被
   * 后来的提交删掉」——这条边界值得各有一条用例。
   */
  test('合并提交里夹带的代码留在树里：仍然阻断', () => {
    const { root } = repositoryWithReview();
    git(root, 'checkout', '--quiet', '-b', 'side');
    commitFile(root, 'control/rules/side.md', '旁支的文档\n');
    git(root, 'checkout', '--quiet', '-');
    commitFile(root, 'control/rules/main.md', '主线的文档\n');
    git(root, 'merge', '--quiet', '--no-commit', '--no-ff', 'side');
    mkdirSync(path.join(root, 'packages', 'a', 'src'), { recursive: true });
    writeFileSync(path.join(root, 'packages', 'a', 'src', 'evil.ts'), 'export const x = 1;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '--no-verify', '-m', '合并 side');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * **`merge -s ours` 把一个已审的修复整个换回旧版本：仍然阻断。**
   *
   * 简化前它守的是「树对比那条腿不是冗余」——`--cc` 只打印「与**所有**父都不同」的文件，
   * 而这次合并的结果恰好等于某个父，于是 `git log` 一个字都不说，只有树对比看得见。
   *
   * **简化后判据只剩树对比，这条依然是活的、且不与「碰了代码」重复**：它守的形状是
   * **已审代码被改回旧版**（修改，不是新增）。实测——把 `git diff` 限成 `--diff-filter=A`
   * （只看新增文件），红的**端到端**只有两条：这一条与「改名搬进文档目录」，而「碰了代码：
   * 阻断」不红。（不记总条数：变异注入在 `diffArgsFor` 还是调用点，会决定那条钉 argv 的
   * 纯函数用例跟不跟着红——理由同 `tasks.md` 的变异表。）
   *
   * 第一版把它当成「随判据消失的用例」删掉了——判据并没有消失，删它是净覆盖损失，
   * 独立 review 逮到（第五轮）。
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
    commitFile(root, 'control/rules/side.md', '旁支的文档\n');
    git(root, 'merge', '--quiet', '-s', 'ours', '--no-verify', '-m', '吞掉主线', 'main');
    git(root, 'checkout', '--quiet', 'main');
    git(root, 'merge', '--quiet', '--ff-only', 'side');

    expect(runGuard(root).status).toBe(2);
  });

  test('标记里不是一个合法 SHA：当没审过', () => {
    const { root, marker } = repositoryWithReview();
    writeFileSync(marker, 'deadbeef\n');
    commitFile(root, 'control/rules/a.md', '改了规矩\n');

    expect(runGuard(root).status).toBe(2);
  });

  /*
   * 标记正对着 HEAD 那一档**一个字都不该说**：那是最常见的情形（刚审完就推），
   * 每次都打一行只会把真正需要注意的那句淹掉。
   */
  /*
   * **改写到标记本身之后，标记不再是祖先，一律阻断。**
   *
   * 那段历史已经不存在，从改写过的历史里推断「改了什么」是本门禁此前所有补丁的来源：
   * 树对比只看得见净变化，于是 `git log` 腿、`--cc`、并集一层层叠上来，每一层都被独立
   * review 用实测反例逼出来过。收成一条判据之后，这一档直接要求重审。多数时候被拦下的
   * 确实是「你要推的东西真的变了」，但**不总是**：记完标记后主干只前进了一份 `.md`、
   * 按 rules §3 强制 rebase，净变化只有文档，这一档也照样重审（design D3）。
   */
  test('amend 之后：拒绝判定，要求重审', () => {
    const { root } = repositoryWithReview();
    // 只改提交消息，树一个字节都没动。
    git(root, 'commit', '--quiet', '--amend', '--no-verify', '-m', '换个说法');

    expect(runGuard(root).status).toBe(2);
  });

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
