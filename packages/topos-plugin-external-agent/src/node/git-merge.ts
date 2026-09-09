import type { ExecutionDirectory } from '../workspace.js';
import { GitCommands } from './git.js';
import { gitDifference } from './git-diff.js';
import { gitTarget } from './git-target.js';

export async function mergeReviewed(
  git: GitCommands,
  directory: ExecutionDirectory,
  fingerprint: string,
  targetBranch?: string,
): Promise<{ conflict: boolean }> {
  const baseline = directory.git;
  if (baseline === undefined) {
    throw new Error('当前任务没有 Git 工作树。');
  }
  return git.lock(baseline.commonDir, async () => {
    const preview = await gitDifference(git, directory, targetBranch);
    const frozenTarget = await gitTarget(git, baseline, targetBranch);
    if (preview.fingerprint !== fingerprint) {
      throw new Error('差异或目标已变化，请刷新预览并重新确认合入。');
    }
    if (!preview.cleanTarget) {
      throw new Error('目标工作区存在未提交内容，请先提交或保存这些内容。');
    }
    const branch = preview.targetBranch;
    if (
      branch === undefined ||
      branch !== frozenTarget.targetBranch ||
      preview.targetHead !== frozenTarget.targetHead ||
      !frozenTarget.cleanTarget
    ) {
      throw new Error('请先在源目录检出有效的目标分支，刷新预览后再合入。');
    }
    const status = await git.text(baseline.worktree, [
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
    ]);
    if (status !== '') {
      await git.run(baseline.worktree, ['add', '--all', '--', '.']);
      if ((await gitDifference(git, directory, targetBranch)).fingerprint !== fingerprint) {
        throw new Error('暂存期间内容变化，请重新审阅后合入。');
      }
      const reviewedTree = await git.text(baseline.worktree, ['write-tree']);
      await git.run(baseline.worktree, ['commit', '-m', 'feat: 保存外部 Agent 已审阅的修改']);
      const committedTree = await git.text(baseline.worktree, ['rev-parse', 'HEAD^{tree}']);
      const afterHook = await git.text(baseline.worktree, [
        'status',
        '--porcelain=v1',
        '--untracked-files=all',
      ]);
      if (reviewedTree !== committedTree || afterHook !== '') {
        throw new Error('提交钩子修改了内容，请重新审阅后合入。');
      }
    }
    const latestTarget = await gitTarget(git, baseline, branch);
    if (JSON.stringify(frozenTarget) !== JSON.stringify(latestTarget)) {
      throw new Error('目标工作区已变化，请刷新预览后重试。');
    }
    if (frozenTarget.originalBranch === undefined) {
      await git.run(baseline.repository, ['switch', '--', branch]);
    }
    const result = await git.raw(baseline.repository, ['merge', '--no-edit', baseline.taskBranch]);
    if (result.code === 0) {
      return { conflict: false };
    }
    const conflicts = await git.text(baseline.repository, [
      'diff',
      '--name-only',
      '--diff-filter=U',
    ]);
    if (conflicts !== '') {
      return { conflict: true };
    }
    throw new Error(result.stderr.toString('utf8') || result.error || 'Git 合入失败。');
  });
}
