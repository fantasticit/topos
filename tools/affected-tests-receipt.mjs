#!/usr/bin/env node
/**
 * 受影响测试回执：把「这棵 tree 的受影响测试已全部通过」落成一份可被独立检出核对的文件。
 *
 * 为什么按 **tree** 而不是 commit 命名：Sumi 的 `gate` 与 `pr-report` 都在头提交的独立
 * 检出里重跑 `check` 流程，那里没有工作区的 `.sumi/runs`，也不能再跑一遍几十分钟的测试；
 * 它们能拿到的只有同一棵 tree。改写提交信息、rebase 到同一内容，tree 不变、回执仍有效；
 * 改任何一个文件，tree 变、回执失效——这正是「测试对象就是待推内容」应有的粒度。
 *
 * 为什么放在用户缓存目录（`~/.cache/topos/test-receipts/`）：独立检出在 `tmpdir` 下，
 * 仓库内的任何路径都到不了那里；`HOME` 是两边唯一共享的坐标。
 *
 * `verify` 的输出**只由回执决定**：Sumi 的 `review/validation` 把 `core/exec` 步骤的
 * `output.log` 摘要进评审请求键，工作区一次运行与门禁检出一次运行必须得到同一份输出，
 * 评审结果才能在门禁里复用。所以这里不打印运行目录、当前时间或环境变量。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutGitRepositoryEnvironment } from './affected-push-git.mjs';

export const RECEIPT_VERSION = 1;
const SHA = /^[0-9a-f]{40}$/u;
const GENERATE_COMMAND = 'pnpm verify:affected';
const DOC_DIRS = ['openspec/', 'control/rules/'];
const DOC_EXTENSIONS = /\.(?:md|png|webp|jpe?g|svg|gif)$/u;

// 仅允许仓库根的说明文件、设计与规则目录中的文档和插图沿用回执。
function isNonCodePath(file) {
  if (/^[^/]+\.(?:md|txt)$/u.test(file)) {
    return true;
  }
  return DOC_DIRS.some((dir) => file.startsWith(dir)) && DOC_EXTENSIONS.test(file);
}

export function receiptsDirOf(env = process.env, home = homedir()) {
  const configured = env.TOPOS_TEST_RECEIPTS_DIR;
  if (typeof configured === 'string' && configured.trim()) {
    return configured;
  }
  return path.join(home, '.cache', 'topos', 'test-receipts');
}

export function receiptPathOf(dir, tree) {
  return path.join(dir, `${tree}.json`);
}

function git(repoRoot, args) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `git ${args.join(' ')} 执行失败`);
  }
  return result.stdout;
}

export function headTreeOf(repoRoot) {
  return git(repoRoot, ['rev-parse', 'HEAD^{tree}']).trim();
}

function isPlan(value) {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.script === 'string' &&
    Array.isArray(value.packages) &&
    value.packages.every((name) => typeof name === 'string')
  );
}

/** 回执形状与归属校验；返回第一条问题，合法时返回 null。纯函数，便于单测。 */
export function receiptProblem(receipt, tree) {
  if (typeof receipt !== 'object' || receipt === null || Array.isArray(receipt)) {
    return '回执不是 JSON 对象';
  }
  if (receipt.version !== RECEIPT_VERSION) {
    return `回执 version 不是 ${RECEIPT_VERSION}`;
  }
  if (receipt.tree !== tree) {
    return `回执的 tree 与当前 HEAD 不符（回执 ${String(receipt.tree)}，当前 ${tree}）`;
  }
  if (typeof receipt.head !== 'string' || !SHA.test(receipt.head)) {
    return '回执的 head 不是合法提交 SHA';
  }
  if (receipt.base !== null && (typeof receipt.base !== 'string' || !SHA.test(receipt.base))) {
    return '回执的 base 不是合法提交 SHA 或 null';
  }
  if (!Array.isArray(receipt.plans) || !receipt.plans.every(isPlan)) {
    return '回执的 plans 不是测试计划数组';
  }
  if (typeof receipt.finishedAt !== 'string' || Number.isNaN(Date.parse(receipt.finishedAt))) {
    return '回执的 finishedAt 不是合法时间';
  }
  return null;
}

export function receiptHint(tree) {
  // 最后一行必须带生成命令：Sumi 的 core/exec 只把输出的最后一行摘进步骤摘要与流程简报。
  return [
    `当前 HEAD 的 tree（${tree.slice(0, 12)}）没有受影响测试回执（推送门禁先核回执再跑测试，git push 不会生成它）；`,
    `请在工作区运行 ${GENERATE_COMMAND}（以 origin/main 为基线跑受影响测试并写回执），再重新运行本流程。`,
  ].join('\n');
}

/**
 * 在受影响测试全部通过后写回执。工作树必须干净：有未提交改动时测试对象与 HEAD 的 tree 不是
 * 同一份内容，回执说不出它证明的是什么。
 */
export function writeReceiptForHead(repoRoot, plans, options = {}) {
  const dir = options.dir ?? receiptsDirOf();
  const now = options.now ?? new Date();
  if (!Array.isArray(plans) || !plans.every(isPlan)) {
    throw new Error('plans 必须是测试计划数组（每项含 script 与 packages）');
  }
  const status = git(repoRoot, ['status', '--porcelain', '--untracked-files=all']);
  if (status.trim()) {
    throw new Error('工作树包含未提交改动，回执无法对应 HEAD 的内容；请先提交或清理。');
  }
  const tree = headTreeOf(repoRoot);
  const head = git(repoRoot, ['rev-parse', 'HEAD']).trim();
  const receipt = {
    version: RECEIPT_VERSION,
    tree,
    head,
    base: options.base ?? null,
    plans,
    finishedAt: now.toISOString(),
  };
  const problem = receiptProblem(receipt, tree);
  if (problem) {
    throw new Error(problem);
  }
  mkdirSync(dir, { recursive: true });
  const target = receiptPathOf(dir, tree);
  writeFileSync(target, `${JSON.stringify(receipt, null, 2)}\n`);
  return { path: target, receipt };
}

export function readReceipt(dir, tree) {
  const target = receiptPathOf(dir, tree);
  if (!existsSync(target)) {
    return null;
  }
  try {
    return JSON.parse(readFileSync(target, 'utf8'));
  } catch {
    return null;
  }
}

/** 两个提交之间改过的文件（`--no-renames`）；任一提交在本仓库里取不到时给 null。 */
function changedFilesBetween(repoRoot, from) {
  const result = spawnSync('git', ['diff', '--name-only', '--no-renames', from, 'HEAD'], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  });
  return result.status === 0 ? result.stdout.split('\n').filter(Boolean).sort() : null;
}

/** 被测试读取的标识：openspec/changes 下按 change 目录名，其余按文件名。 */
export function docReferenceToken(file) {
  const change = /^openspec\/changes\/([^/]+)\//u.exec(file);
  return change ? change[1] : path.posix.basename(file);
}

const TEST_PATHSPECS = [
  ':(glob)**/test/**',
  ':(glob)**/*.test.*',
  ':(glob)**/*.spec.*',
  ':(glob)control/checks/**',
  ':(glob)e2e/**',
];

/**
 * 有没有测试（或 control 检查）可能读这份文档。不少用例直接读文档（规则正文、根 README、
 * change 里的品牌图）并对内容断言，改了它们测试结果就可能变，不能沿用。按引用标识在测试文件里
 * 做字面搜索：宁可多拦（注释里提到也算），不可漏放。
 */
function docReadByTests(repoRoot, file) {
  const result = spawnSync(
    'git',
    ['grep', '-q', '-F', '-e', docReferenceToken(file), 'HEAD', '--', ...TEST_PATHSPECS],
    { cwd: repoRoot, env: withoutGitRepositoryEnvironment(process.env) },
  );
  return result.status === 0;
}

/**
 * 当前 tree 没有回执时，找一张可以沿用的：它的 tree 与当前 HEAD 的 tree 之间只差设计文档、规则与
 * 根说明文件。关闭重命名检测会同时检查旧路径与新路径。有些测试直接读文档，所以还要求被改的文档没有被任何测试
 * 引用（`docReadByTests`）。两条都满足时回执的证明力原样成立，不要求祖先关系——rebase 到同一份代码
 * 上同样可以沿用。
 * 多张都可沿用时取最近完成的一张，输出因此只由仓库状态与回执决定。
 */
function inheritedReceipt(repoRoot, dir) {
  if (!existsSync(dir)) {
    return null;
  }
  const candidates = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => readReceipt(dir, name.slice(0, -'.json'.length)))
    .filter((receipt) => receipt !== null && receiptProblem(receipt, receipt.tree) === null)
    .sort((a, b) => Date.parse(b.finishedAt) - Date.parse(a.finishedAt));
  for (const receipt of candidates) {
    const files = changedFilesBetween(repoRoot, receipt.head);
    if (
      files !== null &&
      files.every(isNonCodePath) &&
      !files.some((file) => docReadByTests(repoRoot, file))
    ) {
      return { receipt, inherited: { from: receipt.head, files } };
    }
  }
  return null;
}

/** 核对当前 HEAD 的 tree 是否有合法回执；没有时尝试沿用纯文档改动之前的那一张。 */
export function verifyReceipt(repoRoot, options = {}) {
  const dir = options.dir ?? receiptsDirOf();
  const tree = headTreeOf(repoRoot);
  const receipt = readReceipt(dir, tree);
  if (!receipt) {
    const found = inheritedReceipt(repoRoot, dir);
    return found === null
      ? { ok: false, tree, message: receiptHint(tree) }
      : { ok: true, tree, receipt: found.receipt, inherited: found.inherited };
  }
  const problem = receiptProblem(receipt, tree);
  if (problem) {
    return { ok: false, tree, message: `${problem}\n${receiptHint(tree)}` };
  }
  return { ok: true, tree, receipt };
}

/** 作为验证证据打印的内容：回执原文加一行结论。只由回执与仓库状态决定，见文件头。 */
export function renderReceipt(receipt, inherited) {
  const count = receipt.plans.length;
  const via =
    inherited === undefined
      ? ''
      : `沿用 ${inherited.from.slice(0, 12)} 的回执（之后只改了 ${inherited.files.length} 个文档文件），`;
  const trailer =
    count === 0
      ? `${via}回执 ${receipt.tree.slice(0, 12)}：0 个测试计划（本次改动未触及工作区门禁，没有可运行的受影响测试），${receipt.finishedAt}`
      : `${via}回执 ${receipt.tree.slice(0, 12)}：${count} 个测试计划全部通过，${receipt.finishedAt}`;
  const evidence = inherited === undefined ? receipt : { ...receipt, inherited };
  return `${JSON.stringify(evidence, null, 2)}\n${trailer}\n`;
}

function parseWriteInput(input) {
  let value;
  try {
    value = JSON.parse(input);
  } catch {
    throw new Error('write 需要从标准输入读取 JSON：{"plans":[...],"base":"<sha>|null"}');
  }
  if (typeof value !== 'object' || value === null || !Array.isArray(value.plans)) {
    throw new Error('write 的输入缺少 plans 数组');
  }
  return { plans: value.plans, base: typeof value.base === 'string' ? value.base : null };
}

/** 命令入口；返回退出码。io 与 input 可注入，便于单测。 */
export function runReceiptCommand(argv, repoRoot, options = {}) {
  const io = options.io ?? {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  };
  const [command] = argv;
  try {
    if (command === 'verify') {
      const outcome = verifyReceipt(repoRoot, { dir: options.dir });
      if (!outcome.ok) {
        io.err(`${outcome.message}\n`);
        return 1;
      }
      io.out(renderReceipt(outcome.receipt, outcome.inherited));
      return 0;
    }
    if (command === 'write') {
      const input = options.input ?? readFileSync(0, 'utf8');
      const { plans, base } = parseWriteInput(input);
      const written = writeReceiptForHead(repoRoot, plans, { dir: options.dir, base });
      io.err(`已写入受影响测试回执：${written.path}\n`);
      return 0;
    }
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  io.err('用法：node tools/affected-tests-receipt.mjs <verify|write>\n');
  return 2;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
  process.exitCode = runReceiptCommand(process.argv.slice(2), repoRoot);
}
