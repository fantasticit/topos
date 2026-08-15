#!/usr/bin/env node
/**
 * Agent PreToolUse 钩子：推送前强制「已通过独立 reviewer 审查」。
 *
 * 背景：rules/git-workflow.md 规定「推送前必须先用独立 review 子代理审查本次改动」，
 * 但纯靠 agent 自觉无机器门禁。本钩子在 Bash 工具执行前读取 stdin 里的命令负载，若检测到
 * 真实 `git push`（排除 --dry-run / -n），而当前 HEAD 尚无「已 review 记录」，则 `exit 2`
 * 阻断并把原因回灌给模型。
 *
 * 「已 review 记录」= `<git-dir>/topos-review-ok` 文件内容 == 当前 HEAD 的完整 SHA。
 * 该文件在 `.git/` 内，不入库、每 clone 独立、随分支切换保留。审查通过后由
 * `node tools/guard-push-review.mjs --record` 写入当前 HEAD；此后只要再产生新 commit
 * （HEAD 变化）就需重新审查，避免「审完又追加未审代码」被静默放行。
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

function gitOutput(args, globalArgs = []) {
  const out = spawnSync('git', [...globalArgs, ...args], { encoding: 'utf8' });
  return out.status === 0 ? out.stdout.trim() : null;
}

function markerPath(globalArgs = []) {
  const dir = gitOutput(['rev-parse', '--absolute-git-dir'], globalArgs);
  return dir ? resolve(dir, MARKER) : null;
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
  const failedPush = pushes.find(({ globalArgs }) => {
    const head = gitOutput(['rev-parse', 'HEAD'], globalArgs);
    return !reviewSatisfied(head, readMarker(globalArgs));
  });
  if (!failedPush) {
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
