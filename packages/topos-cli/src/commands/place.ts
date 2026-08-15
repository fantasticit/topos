/**
 * "我在哪儿"这两件事实：工作目录与 git 分支（状态栏用，tasks 3.2）。
 *
 * 自己读 `.git/HEAD` 而不是 `spawn('git')`：状态栏每次会话开头都要问一次它，
 * 而起一个子进程是几十毫秒起步，且在没装 git 的机器上会抛。读一个文本文件不会。
 *
 * **读不出来就是缺省，绝不编一个"未知分支"**：状态栏上一个假的分支名，
 * 比没有分支名危险得多——它会让人以为自己在某个分支上，而其实不在任何分支上。
 */
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** `.git/HEAD` 里指向分支的那一行。游离头指针时它是一串 sha，不是 ref。 */
const REF_PREFIX = 'ref: refs/heads/';

function gitDirOf(start: string): string | undefined {
  let current = path.resolve(start);
  for (;;) {
    const candidate = path.join(current, '.git');
    try {
      const stat = statSync(candidate);
      if (stat.isDirectory()) {
        return candidate;
      }
      if (stat.isFile()) {
        // worktree / submodule：`.git` 是一个写着 `gitdir: <路径>` 的文件。
        const pointer = readFileSync(candidate, 'utf8').trim();
        const target = pointer.startsWith('gitdir:') ? pointer.slice('gitdir:'.length).trim() : '';
        return target === '' ? undefined : path.resolve(current, target);
      }
    } catch {
      // 不存在就往上走一层。这是唯一的正常分支，不是异常。
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

/**
 * 当前分支名。不在仓库里、或处于游离头指针时返回缺省。
 *
 * 游离头指针不给短 sha：那不是分支，把一串 sha 摆在"分支"这一栏上是在撒谎。
 */
export function gitBranchOf(cwd: string): string | undefined {
  const gitDir = gitDirOf(cwd);
  if (gitDir === undefined) {
    return undefined;
  }
  try {
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    return head.startsWith(REF_PREFIX) ? head.slice(REF_PREFIX.length) : undefined;
  } catch {
    return undefined;
  }
}

/** 家目录压成 `~`：状态栏一行放不下一条绝对路径，而前缀恰恰是最没信息量的一段。 */
export function shortenPath(target: string, home: string | undefined): string {
  if (home === undefined || home === '' || !target.startsWith(home)) {
    return target;
  }
  const rest = target.slice(home.length);
  return rest === '' ? '~' : `~${rest}`;
}
