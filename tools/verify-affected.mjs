#!/usr/bin/env node
/**
 * `pnpm verify:affected`：以 `origin/main` 为基线跑与推送门禁同一套受影响测试，并写回执。
 *
 * 推送门禁（`tools/pre-push.mjs`）与本命令共用 {@link runAffectedWithReceipt}：同一棵 tree
 * 已有相同基线的回执就跳过重复运行并在 stderr 说明；没有就运行，全部通过后写回执。回执的语义与存放
 * 位置见 `affected-tests-receipt.mjs`。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAffectedTestsForPush } from './affected-tests.mjs';
import {
  baseForUpdate,
  git,
  parsePushUpdates,
  scrubGitRepositoryEnvironment,
  validatePushContext,
} from './affected-push-git.mjs';
import { receiptsDirOf, verifyReceipt, writeReceiptForHead } from './affected-tests-receipt.mjs';

const ZERO_OID = '0'.repeat(40);

function pushBases(updates, repoRoot, remoteName) {
  return new Set(
    updates.map((update) => {
      const ref = baseForUpdate(repoRoot, remoteName, update);
      return ref === null ? null : git(repoRoot, ['rev-parse', `${ref}^{commit}`]).trim();
    }),
  );
}

/**
 * 跑受影响测试并写回执；同一 tree 和基线已有回执时跳过。
 * 返回 `{ skipped, plans, receiptPath }`。`runTests` 可注入，便于不起 pnpm 的单测。
 */
export function runAffectedWithReceipt(input, repoRoot, remoteName, options = {}) {
  const dir = options.dir ?? receiptsDirOf();
  const log = options.log ?? ((message) => process.stderr.write(message));
  const runTests = options.runTests ?? runAffectedTestsForPush;
  const mode = options.mode ?? 'core';
  const updates = parsePushUpdates(input);
  if (updates.length === 0) {
    // 没有待推更新时沿用原路径（它会打印「跳过测试」），不写回执：没有 HEAD 可对应。
    runTests(input, repoRoot, remoteName, undefined, undefined, mode);
    return { skipped: false, plans: [], receiptPath: null };
  }
  validatePushContext(updates, repoRoot);
  const bases = pushBases(updates, repoRoot, remoteName);
  const [base] = bases;
  if (!options.force && bases.size === 1) {
    const existing = verifyReceipt(repoRoot, { dir });
    if (existing.ok && existing.receipt.base === base) {
      const source =
        existing.inherited === undefined
          ? '已有受影响测试回执'
          : `沿用 ${existing.inherited.from.slice(0, 12)} 的回执（之后只改了未被测试引用的文档）`;
      log(
        `当前 HEAD 的 tree（${existing.tree.slice(0, 12)}）${source}（${existing.receipt.finishedAt}，${existing.receipt.plans.length} 个计划），跳过重复运行；要强制重跑请加 --force。\n`,
      );
      return { skipped: true, plans: existing.receipt.plans, receiptPath: null };
    }
  }
  const { plans } = runTests(input, repoRoot, remoteName, undefined, undefined, mode);
  if (bases.size !== 1) {
    return { skipped: false, plans, receiptPath: null };
  }
  const after = pushBases(updates, repoRoot, remoteName);
  if (after.size !== 1 || !after.has(base)) {
    throw new Error('测试期间推送基准发生变化，请按最新基准重新运行受影响测试。');
  }
  const written = writeReceiptForHead(repoRoot, plans, { dir, base });
  log(`已写入受影响测试回执：${written.path}\n`);
  return { skipped: false, plans, receiptPath: written.path };
}

/** 把当前 HEAD 相对 `origin/main` 的范围表示成一条 pre-push 输入行。 */
export function pushInputForHead(repoRoot, remoteName) {
  const head = git(repoRoot, ['rev-parse', 'HEAD']).trim();
  const branch = git(repoRoot, ['symbolic-ref', '--quiet', '--short', 'HEAD'], true)?.trim();
  const ref = `refs/heads/${branch || 'detached'}`;
  if (
    git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remoteName}/main`], true) ===
    null
  ) {
    throw new Error(`本地没有 ${remoteName}/main；请先执行 git fetch ${remoteName} main。`);
  }
  return `${ref} ${head} ${ref} ${ZERO_OID}\n`;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  scrubGitRepositoryEnvironment(process.env);
  try {
    const repoRoot = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim();
    const force = process.argv.includes('--force');
    const input = pushInputForHead(repoRoot, 'origin');
    if (process.argv.includes('--full')) {
      runAffectedTestsForPush(
        input,
        repoRoot,
        'origin',
        undefined,
        undefined,
        process.platform === 'win32' ? 'native-windows' : 'full',
      );
    } else {
      runAffectedWithReceipt(input, repoRoot, 'origin', { force });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`受影响测试验证失败：${message}\n`);
    process.exit(1);
  }
}
