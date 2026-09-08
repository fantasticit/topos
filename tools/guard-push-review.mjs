#!/usr/bin/env node
/**
 * Agent PreToolUse 钩子：推送前强制「已通过独立 reviewer 审查」。
 *
 * 背景：rules/git-workflow.md 规定「推送前必须先用独立 review 子代理审查本次改动」，
 * 但纯靠 agent 自觉无机器门禁。本钩子在 Bash 工具执行前读取 stdin 里的命令负载，若检测到
 * 真实 `git push`（排除 --dry-run / -n），而当前 HEAD 尚无「已 review 记录」，则 `exit 2`
 * 阻断并把原因回灌给模型。
 *
 * 「已 review 记录」存在 `<git-dir>/topos-review-ok`（内容是通过审查那次的 `HEAD` SHA）。
 * 该文件在 `.git/` 内，不入库、每 clone 独立、随分支切换保留。审查通过后由
 * `node tools/guard-push-review.mjs --record` 写入当前 HEAD。**判据不是这串 SHA 与 HEAD
 * 相等**，见下一段。
 *
 * **HEAD 变了不必然要重审——代码变了才要。** 判据是「从已 review 的那次到现在，
 * 有没有动过代码路径」（{@link isNonCodePath} 划的那条线）：reviewer 提一句「这段注释
 * 写反了」、作者改完再提交，diff 全在 `openspec/` 与 `rules/` 里时，标记继续有效。
 * 实测一次改动里有三轮 review 是被这种纯文档提交烧掉的。
 *
 * 放行时**一定在 stderr 打一行说明**：一道悄悄放行的门禁等于没有门禁，出事时也查不出
 * 是谁放的。判定不了一律当没审过——这条门禁存在的全部理由就是不让未审代码溜过去。
 *
 * 「判定不了」实测只有两档：标记那个提交**已被 gc 回收**，以及标记文件的内容不是一个
 * 合法 SHA。`commit --amend` 与 `rebase` **不在其中**——旧提交还在对象库里，`git diff`
 * 照常算得出来，因此走的是正常判定。别把这两个写成「判定不了」的例子。
 *
 * 当前由 Claude Code 与 Codex 复用；其它端的纪律仍由 husky/CI/人审兜底
 *（见 coding-standards.md §1.7）。
 *
 * 逃生舱：确需跳过（紧急推送 / 纯配置改动等）时设 `ALLOW_UNREVIEWED_PUSH=1` 显式放行，
 * 语义对标 guard-git-branch.mjs 的 `ALLOW_MAIN_GIT=1`。
 *
 * 退出码：0 放行 / 非 push 上下文 / --record 成功；2 阻断（stderr 原因回灌模型）。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseGitSubcommands } from './guard-git-branch.mjs';

const MARKER = 'topos-review-ok';

/**
 * 命令中是否含「真实 push」（排除 --dry-run 与 -n）。纯函数，便于单测。
 * @param {string} command
 * @returns {boolean}
 */
export function commandHasRealPush(command) {
  return realPushCommands(command).length > 0;
}

export function realPushCommands(command) {
  return parseGitSubcommands(command).filter(
    ({ sub, args }) => sub === 'push' && !args.includes('--dry-run') && !args.includes('-n'),
  );
}

/**
 * 标记 SHA 是否满足「已 review」：非空且与当前 HEAD 完全一致。纯函数，便于单测。
 * @param {string | null} headSha
 * @param {string | null} markerSha
 * @returns {boolean}
 */
export function reviewSatisfied(headSha, markerSha) {
  return Boolean(headSha) && headSha === markerSha;
}

/**
 * 只有这两个目录下的**文档类文件**能被豁免。整目录前缀豁免过一次，实测口子很大：
 * `git ls-files openspec` 里有几十个非文档文件（数字随 main 变，别写死），其中
 * `acceptance/` 下十几个 `.mjs`
 * 是**产出验收报告的可执行脚本**，另有 `ui/` 里的 `.js` / `.py` / `.html`。改验收脚本
 * 能改验收结论，那正是这道门禁该挡的形状。
 */
const DOC_DIRS = ['openspec/', 'rules/'];

/** 文档与它的插图。**不含 `.yaml` / `.json`**：那些是配置与基线数据，改了要重审。 */
const DOC_EXTENSIONS = /\.(?:md|png|webp|jpe?g|svg|gif)$/u;

/**
 * 这个路径**不是代码**吗。
 *
 * 两类豁免，都收得很紧：
 *
 *  1. `openspec/` 与 `rules/` 下的**文档与插图**（设计决策、规矩、UX 初稿）；
 *  2. 仓库根那几份说明文件（`AGENTS.md` / `CLAUDE.md` / `README.md` …）。
 *
 * **划线的判据是「谁的运行时」，不是「写给谁看」。** 根说明文件与 `rules/` 同样是写给
 * 模型读的，但它们治理的是**开发流程**；`prompts/` 下的 `.md` 治理的是**产品运行时**，
 * 改它等于改模型在产品里的行为，与改一行 TypeScript 没有区别——所以后者一个字都不豁免。
 * 这也是为什么根锚点是 `^[^/]+\.`：按后缀一刀切会把 `prompts/*.md` 一起放走。
 *
 * @param {string} file 仓库相对路径（`git diff --name-only` 的原样输出）
 * @returns {boolean}
 */
export function isNonCodePath(file) {
  if (/^[^/]+\.(?:md|txt)$/u.test(file)) {
    return true;
  }
  return DOC_DIRS.some((dir) => file.startsWith(dir)) && DOC_EXTENSIONS.test(file);
}

/** 这一批改动里有没有碰到代码。空数组算「没碰」。 */
export function codeChangedIn(files) {
  return files.some((file) => !isNonCodePath(file));
}

/**
 * 问「从标记那次到现在改了哪些文件」的那条 argv。
 *
 * 三处讲究，都是**写错了也不会报错**的那种，所以抽出来让用例逐个钉住：
 *
 *  1. **两点，且方向是 `标记..HEAD`**。三点（`...`）比的是分叉点，rebase 之后会把上游
 *     的改动一起算进来、判定反而更松；方向写反（`HEAD..标记`）在只往前走的分支上恒为空，
 *     等于永远放行。
 *  2. **`--no-renames`**。`git diff --name-only` 默认开重命名检测，一次改名**只打印目标
 *     路径**——于是 `git mv packages/…/src/index.ts rules/moved.md` 在这里看起来只有一份
 *     文档改动，门禁放行并打出「只改了设计文档与规则」，而那个源文件已被删掉推上远端。
 *     独立 review 实测复现。关掉之后源与目标各占一行，源路径把这次改动打回代码那一侧；
 *     文档目录内部的改名两边都是文档，仍然放行，不误伤。
 */
export function diffArgsFor(markerSha) {
  return ['diff', '--name-only', '--no-renames', `${markerSha}..HEAD`];
}

/**
 * 问「这段历史里**每个提交各自碰过**哪些文件」的那条 argv。
 *
 * 与 {@link diffArgsFor} 的区别就是这次要堵的那个口子：`git diff` 比的是两棵**树**，
 * 于是「先提交一份调试文件、下一个提交又删掉」在它眼里等于什么都没做——两个未审提交
 * 连同内容照样推上远端，而门禁还打出一行「没有任何文件变化」。这不需要刻意为之：
 * `git revert` 一个试错提交、加了又删一份 `.env`，都是这个形状。
 *
 * **`--cc` 展开合并提交自己那一份改动**。不加的话（`--diff-merges=off` 是默认），
 * 「一个合并提交夹带进来、另一个合并提交又删掉」这一档两条路都看不见：树对比里它净
 * 变化为零，log 里它压根不打印。独立 review 实测复现过。
 *
 * `--pretty=format:` 把提交头压成空行，与文件名混在一起交给调用方按空串过滤。
 */
export function logArgsFor(markerSha) {
  return ['log', '--name-only', '--no-renames', '--cc', '--pretty=format:', `${markerSha}..HEAD`];
}

/**
 * 把两次 `--name-only` 的输出并成一份**去重**的文件清单。
 *
 * 去重不只是整洁：放行说明里那个「N 个文件」是审计记录的一部分，而 `git log` 会为
 * 每个提交各打印一次同名文件——同一份 `rules/a.md` 连改两个提交，不去重就会说成
 * 「2 个文件」。
 */
export function mergedFileList(...outputs) {
  const files = new Set();
  for (const output of outputs) {
    for (const line of output.split('\n')) {
      if (line.length > 0) {
        files.add(line);
      }
    }
  }
  return [...files];
}

/**
 * `git diff --name-only` 的输出 → 有没有碰过代码。
 *
 * **`null` 原样传出去，不许塌成 `false`。** 这个函数是「判定不了就当没审过」那条不变量
 * 的**产生侧**——把它写成 `return false`（问不出来就放行）时，消费侧那几条用例一条都不
 * 会红。实测过。
 *
 * @param {string | null} diffOutput
 * @returns {boolean | null}
 */
export function codeChangedFromDiff(diffOutput) {
  if (diffOutput === null) {
    return null;
  }
  return codeChangedIn(diffOutput.split('\n').filter((line) => line.length > 0));
}

/**
 * 标记文件里那串东西是不是一个能拿去问 git 的 SHA。
 *
 * 不合法就当「判定不了」，而不是把它原样拼进 argv：marker 被截断或写坏时，
 * `git diff <垃圾>..HEAD` 的行为不该由 git 的错误处理来决定。
 */
export function isRecordedSha(value) {
  return typeof value === 'string' && /^[0-9a-f]{40}$/u.test(value);
}

/**
 * 放行时在 stderr 说的那句话。**悄悄放行的门禁等于没有门禁。**
 *
 * 两种情形要分开说：什么都没改（`commit --amend` 只改了消息，或加了又删回去），
 * 与只改了文档。此前两种共用一句「只改了设计文档与规则」——那在第一种情形下是假话，
 * 而一行会说谎的审计记录比没有更糟。
 *
 * @param {string} markerSha
 * @param {readonly string[]} changedFiles
 * @returns {string}
 */
export function releaseNoticeOf(markerSha, changedFiles) {
  const scope =
    changedFiles.length === 0
      ? '没有任何文件变化'
      : `只改了设计文档与规则（${String(changedFiles.length)} 个文件）`;
  return `自上次 review（${markerSha}）以来${scope}，代码树未变，沿用该次审查结论放行。\n`;
}

/**
 * review 还算不算数。
 *
 * @param {string | null} headSha
 * @param {string | null} markerSha
 * @param {(markerSha: string) => boolean | null} codeChangedSince
 *   从标记那次到 HEAD 有没有动过代码；`null` = 答不上来。
 * @returns {boolean}
 */
export function reviewStillValid(headSha, markerSha, codeChangedSince) {
  if (reviewSatisfied(headSha, markerSha)) {
    return true;
  }
  if (!headSha || !markerSha) {
    return false;
  }
  // 答不上来就当没审过：放行一次未审的代码改动，比多审一轮贵得多。
  return codeChangedSince(markerSha) === false;
}

function readCommandFromPayload() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8'); // fd 0 = stdin
  } catch {
    return null;
  }
  try {
    const command = JSON.parse(raw)?.tool_input?.command;
    return typeof command === 'string' && command.length > 0 ? command : null;
  } catch {
    return null;
  }
}

/** 这条 git 命令跑通了吗（只看退出码，不要输出）。 */
function gitSucceeds(args, globalArgs = []) {
  return spawnSync('git', [...globalArgs, ...args], { encoding: 'utf8' }).status === 0;
}

function gitOutput(args, globalArgs = []) {
  const out = spawnSync('git', [...globalArgs, ...args], { encoding: 'utf8' });
  return out.status === 0 ? out.stdout.trim() : null;
}

function markerPath(globalArgs = []) {
  const dir = gitOutput(['rev-parse', '--absolute-git-dir'], globalArgs);
  return dir ? resolve(dir, MARKER) : null;
}

/**
 * 从 `markerSha` 到 HEAD 改了哪些文件。`null` = 问不出来（SHA 不合法、那个提交已被回收）。
 *
 * **「加了又删」在 marker 仍是 HEAD 祖先的那一档挡得住**——下面那条 `git log` 腿逐个提交
 * 看碰过什么。它挡不住的只剩 `amend` / `rebase` 之后那一档：那时那段历史已经不存在，
 * 只剩两棵树的差，而树差天然只看得见净变化。这条边界记在 change 的已知口子里。
 *
 * （这段话曾经写着「新判据挡不住加了又删」——那是加上 log 腿**之前**的实情，第三轮之后
 * 就不成立了，第七轮 review 把它揪了出来。）
 *
 * @returns {readonly string[] | null}
 */
function changedFilesSince(markerSha, globalArgs = []) {
  if (!isRecordedSha(markerSha)) {
    return null;
  }
  /*
   * **两条都要问，取并集。** 各自兜住对方看不见的那一半：
   *
   *  - `git log --name-only --cc` 逐个提交看碰过什么：「加了又删」挡得住；`--cc` 让
   *    合并提交自己那份改动也展开（不加它，冲突解决时 `git add -A` 夹带进来的文件一个
   *    字都不打印）。
   *  - `git diff` 比两棵**树**：`--cc` 只打印「与**所有**父都不同」的文件，于是
   *    `git merge -s ours` 把一个已审的修复整个换回旧版本时，log 一个字都不说——那份
   *    文件相对某个父没有变化。树对比看得见。
   *
   * **中间一度以为 log 加了 `--cc` 之后已是超集、把树对比撤了，那是错的**：当时的依据
   * 是「只用 log」这个变异杀不死，而真正的原因是**缺一条 `-s ours` 的用例**，不是那条
   * 腿冗余。用变异杀不死去论证代码可以删，因果是反的——正确反应是把断言挪到有区分力
   * 的那一层。独立 review 实测了这个回归：门禁 `exit 0`，还打出「代码树未变」。
   *
   * marker 不是 HEAD 祖先时（`amend` / `rebase`）那段历史已经不存在，只剩树对比，
   * 那一档天然只看得见净变化。
   */
  const linear = gitSucceeds(['merge-base', '--is-ancestor', markerSha, 'HEAD'], globalArgs);
  const fromDiff = gitOutput(diffArgsFor(markerSha), globalArgs);
  const fromLog = linear ? gitOutput(logArgsFor(markerSha), globalArgs) : '';
  if (fromDiff === null || fromLog === null) {
    return null;
  }
  return mergedFileList(fromDiff, fromLog);
}

function readMarker(globalArgs = []) {
  const p = markerPath(globalArgs);
  if (!p) {
    return null;
  }
  try {
    return readFileSync(p, 'utf8').trim();
  } catch {
    return null;
  }
}

// 仅在作为脚本直接运行时执行 IO；被 import 时只导出纯函数（供单测）。
if (process.argv[1] && process.argv[1].endsWith('guard-push-review.mjs')) {
  // --record：审查通过后记录当前 HEAD 为「已 review」。
  if (process.argv.includes('--record')) {
    const head = gitOutput(['rev-parse', 'HEAD']);
    const p = markerPath();
    if (!head || !p) {
      process.stderr.write('无法定位 git 仓库 / HEAD，未能记录 review 标记。\n');
      process.exit(1);
    }
    writeFileSync(p, `${head}\n`);
    process.stdout.write(`已记录 review 标记：${head}\n`);
    process.exit(0);
  }

  if (process.env.ALLOW_UNREVIEWED_PUSH === '1') {
    process.exit(0);
  }
  const command = readCommandFromPayload();
  const pushes = command ? realPushCommands(command) : [];
  if (pushes.length === 0) {
    process.exit(0);
  }
  let notice = null;
  const failedPush = pushes.find(({ globalArgs }) => {
    const head = gitOutput(['rev-parse', 'HEAD'], globalArgs);
    const marker = readMarker(globalArgs);
    let files = null;
    const valid = reviewStillValid(head, marker, (sha) => {
      files = changedFilesSince(sha, globalArgs);
      return codeChangedFromDiff(files === null ? null : files.join('\n'));
    });
    // 精确匹配那一档不说话（`reviewStillValid` 短路，回调没跑，`files` 仍是 null）。
    if (valid && marker && files !== null) {
      notice = releaseNoticeOf(marker, files);
    }
    return !valid;
  });
  if (!failedPush) {
    if (notice) {
      // 放行也要留声：悄悄放行的门禁等于没有门禁。
      process.stderr.write(notice);
    }
    process.exit(0);
  }
  const head = gitOutput(['rev-parse', 'HEAD'], failedPush.globalArgs);
  const lines = [
    '推送前必须先用独立 review agent 审查本次改动（rules/git-workflow.md）。',
    `当前 HEAD ${head ?? '(未知)'} 尚无通过 review 的记录，push 被阻断。`,
    '请依次：',
    '  1) 用 Agent 工具启动全新上下文的独立 reviewer 审查本次改动（git diff 相对中心仓 main）；',
    '  2) 处理完发现后执行 `node tools/guard-push-review.mjs --record` 记录当前 HEAD；',
    '  3) 再重试 push。',
    '（确需跳过时设 ALLOW_UNREVIEWED_PUSH=1 放行。）',
    '',
  ];
  process.stderr.write(lines.join('\n'));
  process.exit(2);
}
