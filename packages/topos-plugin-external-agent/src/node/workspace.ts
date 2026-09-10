import { access, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { ExecutionDirectory, WorkspaceManager } from '../workspace.js';
import { digest, GitCommands, type NodeWorkspaceOptions } from './git.js';
import { gitDifference } from './git-diff.js';
import { mergeReviewed } from './git-merge.js';
import { executionExclusive } from './execution-lock.js';

export function createNodeWorkspaceManager(options: NodeWorkspaceOptions): WorkspaceManager {
  const git = new GitCommands(options);
  return {
    prepare: (id, project) => prepare(git, id, project),
    materialize: (directory) => materialize(git, directory),
    async exclusive(directory, signal, action) {
      // 非 Git 目录首期全局串行，也覆盖符号链接、大小写别名与祖先/后代目录重叠。
      const key = directory.git === undefined ? 'non-git-directories' : directory.git.worktree;
      return executionExclusive(options.docs, key, signal, action);
    },
    diff: (directory, branch) => gitDifference(git, directory, branch),
    merge: (directory, fingerprint, branch) => mergeReviewed(git, directory, fingerprint, branch),
  };
}

async function prepare(git: GitCommands, id: string, project: string): Promise<ExecutionDirectory> {
  if (!/^[a-zA-Z0-9-]+$/u.test(id)) {
    throw new Error('工作树任务标识无效。');
  }
  const normalized = await realpath(project);
  const probe = await git.raw(normalized, ['rev-parse', '--show-toplevel']);
  if (probe.code !== 0) {
    if (probe.error !== undefined) {
      throw new Error(probe.error);
    }
    return { project: normalized, cwd: normalized };
  }
  const repository = await realpath(probe.stdout.toString('utf8').trim());
  const common = await git.text(repository, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  const commonDir = await realpath(common);
  const head = await git.text(repository, ['rev-parse', 'HEAD']);
  const targetBranch = await git.branch(repository);
  const relativeProject = path.relative(repository, normalized);
  const worktree = path.resolve(git.options.root, digest(commonDir).slice(0, 20), id);
  const inside = path.relative(repository, worktree);
  if (
    inside === '' ||
    (!inside.startsWith(`..${path.sep}`) && inside !== '..' && !path.isAbsolute(inside))
  ) {
    throw new Error('工作树目录不能位于源仓库内。请将应用数据目录设置在仓库外，再创建外部任务。');
  }
  const dirtySource =
    (await git.text(repository, ['status', '--porcelain=v1', '--untracked-files=all'])) !== '';
  return {
    project: normalized,
    cwd: path.join(worktree, relativeProject),
    git: {
      repository,
      commonDir,
      head,
      relativeProject,
      dirtySource,
      worktree,
      taskBranch: `codex/external-agent/${id}`,
      ...(targetBranch === undefined ? {} : { targetBranch }),
    },
  };
}

async function materialize(git: GitCommands, directory: ExecutionDirectory): Promise<void> {
  const baseline = directory.git;
  if (baseline === undefined) {
    await access(directory.cwd);
    return;
  }
  await git.lock(baseline.commonDir, async () => {
    let exists = true;
    try {
      await access(baseline.worktree);
    } catch {
      exists = false;
    }
    if (exists) {
      const common = await git.text(baseline.worktree, [
        'rev-parse',
        '--path-format=absolute',
        '--git-common-dir',
      ]);
      if (
        (await realpath(common)) !== baseline.commonDir ||
        (await git.branch(baseline.worktree)) !== baseline.taskBranch
      ) {
        throw new Error('任务工作树归属发生变化，已拒绝启动。');
      }
      return;
    }
    if (
      (await git.text(baseline.repository, ['rev-parse', 'HEAD'])) !== baseline.head ||
      (await git.branch(baseline.repository)) !== baseline.targetBranch
    ) {
      throw new Error('授权后的 Git 基线已变化，请重新创建任务。');
    }
    await mkdir(path.dirname(baseline.worktree), { recursive: true });
    await git.run(baseline.repository, [
      'worktree',
      'add',
      '-b',
      baseline.taskBranch,
      baseline.worktree,
      baseline.head,
    ]);
    await access(directory.cwd);
  });
}
