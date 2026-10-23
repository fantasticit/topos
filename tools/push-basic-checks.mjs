import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';
import {
  changedFilesForPush,
  git,
  parsePushUpdates,
  validatePushContext,
} from './affected-push-git.mjs';
import { isSkillAsset, isSumiGeneratedAsset } from './lint-scope.mjs';

const SOURCE = /\.(?:[cm]?js|[cm]?ts|tsx|jsx)$/u;
// 目前只有 app 配置了 CSS parser；其它样式仍执行格式检查，避免被 TS parser 误判。
const CSS_SOURCE = /^packages\/topos-app\/.*\.css$/u;
const FORMAT = /\.(?:[cm]?js|[cm]?ts|tsx|jsx|css|json|md|ya?ml)$/u;

/** 基础检查使用完整 PR 差异；后续只推文档也不能掩盖之前提交的违规。 */
export function basicFilesForPush(input, repoRoot, remoteName) {
  const updates = parsePushUpdates(input);
  validatePushContext(updates, repoRoot);
  if (updates.length === 0) {
    return [];
  }
  const files = new Set(changedFilesForPush(updates, repoRoot, remoteName));
  const tracked = new Set(
    git(repoRoot, ['ls-tree', '-r', '--name-only', '-z', updates[0].localSha]).split('\0'),
  );
  const central =
    git(repoRoot, ['remote', 'get-url', 'upstream'], true) === null ? remoteName : 'upstream';
  const remoteHead = git(
    repoRoot,
    ['symbolic-ref', '--quiet', `refs/remotes/${central}/HEAD`],
    true,
  )?.trim();
  const candidates = remoteHead
    ? [remoteHead]
    : [`refs/remotes/${central}/main`, `refs/remotes/${central}/master`];
  for (const update of updates) {
    const base = candidates
      .map((ref) => git(repoRoot, ['merge-base', update.localSha, ref], true)?.trim())
      .find(Boolean);
    // 找不到默认分支时保守检查整个提交，不能把未知范围当成没有改动。
    const output = base
      ? git(repoRoot, ['diff', '--name-only', '-z', base, update.localSha, '--'])
      : git(repoRoot, ['ls-tree', '-r', '--name-only', '-z', update.localSha]);
    for (const file of output.split('\0').filter(Boolean)) {
      files.add(file);
    }
  }
  return [...files]
    .filter((file) => {
      if (
        !tracked.has(file) ||
        !FORMAT.test(file) ||
        isSkillAsset(file) ||
        isSumiGeneratedAsset(file)
      ) {
        return false;
      }
      if (!lstatSync(path.join(repoRoot, file)).isFile()) {
        throw new Error(`基础检查拒绝非普通文件：${file}`);
      }
      return true;
    })
    .sort();
}

function executeCheck(repoRoot, args) {
  const cli = path.join(repoRoot, 'node_modules', ...args[0].split('/'));
  if (!existsSync(cli)) {
    throw new Error('基础检查依赖缺失，请先在当前工作树执行 pnpm install。');
  }
  // 直接启动 Node 并逐项传参，含空格、& 等字符的文件名不会被 shell 再解释。
  const result = spawnSync(process.execPath, [cli, ...args.slice(1)], {
    cwd: repoRoot,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.status !== 0) {
    const error = new Error(`基础检查失败：${args[0]}；尚未启动构建或测试。`);
    error.exitCode = result.status ?? 1;
    throw error;
  }
}

export function runBasicChecksForPush(
  input,
  repoRoot,
  remoteName,
  execute = executeCheck,
  write = (message) => process.stdout.write(message),
) {
  const files = basicFilesForPush(input, repoRoot, remoteName);
  const checks = [
    {
      args: ['eslint/bin/eslint.js', '--max-warnings=0', '--'],
      files: files.filter((file) => SOURCE.test(file) || CSS_SOURCE.test(file)),
    },
    { args: ['prettier/bin/prettier.cjs', '--check', '--'], files },
  ];
  write(`基础检查（最终 PR 差异）：${files.length} 个文件\n`);
  for (const file of files) {
    write(`- ${file}\n`);
  }
  for (const check of checks) {
    for (let index = 0; index < check.files.length; index += 40) {
      execute(repoRoot, [...check.args, ...check.files.slice(index, index + 40)]);
      validatePushContext(parsePushUpdates(input), repoRoot);
    }
  }
  return files;
}
