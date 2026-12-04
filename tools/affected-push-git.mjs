import { spawnSync } from 'node:child_process';

const ZERO_OID = /^0+$/;
const GIT_REPOSITORY_ENVIRONMENT = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
];

const normalized = (file) => file.replaceAll('\\', '/').replace(/^\.\//, '');
const sorted = (values) => [...values].sort((left, right) => left.localeCompare(right));

/**
 * **原地**剥掉当前进程里 hook 导出的 Git 仓库环境。
 *
 * pre-push 在钩子里运行，`GIT_DIR` 等指向主仓库；它随后拉起的构建与测试子进程会继承这份环境，
 * 任何在测试里建合成仓库的 `git init` / `git config` 都会落到主仓库上（实测把主仓库改成
 * `core.bare=true`）。门禁入口一开始就调用它，子进程从此只拿到干净环境。
 */
export function scrubGitRepositoryEnvironment(environment) {
  for (const name of GIT_REPOSITORY_ENVIRONMENT) {
    delete environment[name];
  }
  return environment;
}

/** 在指定目录发现 Git 仓库，不能沿用调用方 hook 指向的仓库与索引。 */
export function withoutGitRepositoryEnvironment(environment) {
  const clean = { ...environment };
  for (const name of GIT_REPOSITORY_ENVIRONMENT) {
    delete clean[name];
  }
  return clean;
}

/** 解析 Git pre-push 通过 stdin 传入的 ref 更新。 */
export function parsePushUpdates(input) {
  return input
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/u);
      if (!localRef || !localSha || !remoteRef || !remoteSha) {
        throw new Error(`无法解析 pre-push 输入：${line}`);
      }
      return { localRef, localSha, remoteRef, remoteSha };
    })
    .filter(({ localSha }) => !ZERO_OID.test(localSha));
}

/** 当前工作树必须与所有待推 ref 指向同一提交，否则测试结果不能证明待推内容。 */
export function pushContextProblem(localCommits, headSha, worktreeStatus) {
  if (localCommits.some((sha) => sha !== headSha)) {
    return '待推送 ref 未全部指向当前 HEAD；请检出对应提交后分别推送。';
  }
  if (worktreeStatus.trim()) {
    return '工作树包含未提交改动；请提交或暂存到别处后再推送。';
  }
  return null;
}

export function git(repoRoot, args, allowFailure = false) {
  const result = spawnSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    env: withoutGitRepositoryEnvironment(process.env),
  });
  if (result.status !== 0 && !allowFailure) {
    throw new Error(result.stderr.trim() || `git ${args.join(' ')} 执行失败`);
  }
  return result.status === 0 ? result.stdout : null;
}

function nulSeparated(output) {
  return output.split('\0').filter(Boolean).map(normalized);
}

function baseForNewBranch(repoRoot, remoteName, localSha) {
  const remoteHead = git(
    repoRoot,
    ['symbolic-ref', '--quiet', `refs/remotes/${remoteName}/HEAD`],
    true,
  )?.trim();
  const candidates = remoteHead
    ? [remoteHead]
    : [`refs/remotes/${remoteName}/main`, `refs/remotes/${remoteName}/master`];
  for (const candidate of candidates) {
    const base = git(repoRoot, ['merge-base', localSha, candidate], true)?.trim();
    if (base) {
      return base;
    }
  }
  return null;
}

/** rebase 后的新提交若完整包含最新主分支，只需检查它相对主分支新增的内容。 */
function baseForRewrittenBranch(repoRoot, remoteName, localSha) {
  const remoteHead = git(
    repoRoot,
    ['symbolic-ref', '--quiet', `refs/remotes/${remoteName}/HEAD`],
    true,
  )?.trim();
  const candidates = remoteHead
    ? [remoteHead]
    : [`refs/remotes/${remoteName}/main`, `refs/remotes/${remoteName}/master`];
  for (const candidate of candidates) {
    if (git(repoRoot, ['merge-base', '--is-ancestor', candidate, localSha], true) !== null) {
      return candidate;
    }
  }
  return null;
}

export function baseForUpdate(repoRoot, remoteName, update) {
  if (ZERO_OID.test(update.remoteSha)) {
    return baseForNewBranch(repoRoot, remoteName, update.localSha);
  }
  const remoteKnown = git(repoRoot, ['cat-file', '-e', `${update.remoteSha}^{commit}`], true);
  if (remoteKnown === null) {
    throw new Error(`远端基线不在本地对象库；请先执行 git fetch ${remoteName} 后重试。`);
  }
  const fastForward = git(
    repoRoot,
    ['merge-base', '--is-ancestor', update.remoteSha, update.localSha],
    true,
  );
  return fastForward !== null
    ? update.remoteSha
    : (baseForRewrittenBranch(repoRoot, remoteName, update.localSha) ?? update.remoteSha);
}

/** 精确读取本次 push 的提交差异；新分支以远端默认分支的 merge-base 为基线。 */
export function changedFilesForPush(updates, repoRoot, remoteName) {
  const files = new Set();
  for (const update of updates) {
    const base = baseForUpdate(repoRoot, remoteName, update);
    const output = base
      ? git(repoRoot, ['diff', '--name-only', '--no-renames', '-z', base, update.localSha, '--'])
      : git(repoRoot, ['ls-tree', '-r', '--name-only', '-z', update.localSha]);
    for (const file of nulSeparated(output)) {
      files.add(file);
    }
  }
  return sorted(files);
}

export function validatePushContext(updates, repoRoot) {
  if (updates.length === 0) {
    return;
  }
  const headSha = git(repoRoot, ['rev-parse', 'HEAD']).trim();
  const localCommits = updates.map(({ localSha }) =>
    git(repoRoot, ['rev-parse', `${localSha}^{commit}`]).trim(),
  );
  const worktreeStatus = git(repoRoot, ['status', '--porcelain', '--untracked-files=all']);
  const problem = pushContextProblem(localCommits, headSha, worktreeStatus);
  if (problem) {
    throw new Error(problem);
  }
}
