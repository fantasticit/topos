import type { GitBaseline } from '../workspace.js';
import type { GitCommands } from './git.js';

export async function gitTarget(git: GitCommands, baseline: GitBaseline, selected?: string) {
  const repository = baseline.repository;
  const originalHead = await git.text(repository, ['rev-parse', 'HEAD']);
  const originalBranch = await git.branch(repository);
  const targetBranch = selected ?? originalBranch;
  const branches = (
    await git.text(repository, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'])
  )
    .split('\n')
    .filter((branch) => branch !== '' && branch !== baseline.taskBranch);
  if (
    targetBranch !== undefined &&
    (!branches.includes(targetBranch) ||
      (originalBranch !== undefined && originalBranch !== targetBranch))
  ) {
    throw new Error('请选择有效本地分支；原目录已有分支时只能合入该分支。');
  }
  const targetHead =
    targetBranch === undefined
      ? originalHead
      : await git.text(repository, ['rev-parse', '--verify', `refs/heads/${targetBranch}`]);
  const cleanTarget =
    (await git.text(repository, ['status', '--porcelain=v1', '--untracked-files=all'])) === '';
  return { originalHead, originalBranch, targetHead, targetBranch, cleanTarget, branches };
}
