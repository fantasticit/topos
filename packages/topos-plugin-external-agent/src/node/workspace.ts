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
    prepare: (id, project, startCommit) => prepare(git, id, project, startCommit),
    isolate: (id, directory) =>
      directory.git || directory.isolated
        ? Promise.resolve(directory)
        : prepare(git, id, directory.project),
    materialize: (directory) => materialize(git, directory),
    async exclusive(directory, signal, action) {
      // 旧共享目录仍保留保守互斥，只有任务独占目录才各自执行；直接在工作区执行的任务按工作区串行。
      const key =
        directory.git?.worktree ??
        (directory.isolated || directory.inPlace ? directory.cwd : 'non-git-directories');
      return executionExclusive(options.docs, key, signal, action);
    },
    diff: (directory, branch) => gitDifference(git, directory, branch),
    merge: (directory, fingerprint, branch) => mergeReviewed(git, directory, fingerprint, branch),
  };
}

async function prepare(
  git: GitCommands,
  id: string,
  project: string,
  startCommit?: string,
): Promise<ExecutionDirectory> {
  if (!/^[a-zA-Z0-9-]+$/u.test(id)) {
    throw new Error('工作树任务标识无效。');
  }
  if (startCommit !== undefined && !/^[a-f0-9]{40}$/u.test(startCommit)) {
    throw new Error('修复基线必须是完整的 Git 提交编号。');
  }
  const normalized = await realpath(project);
  const probe = await git.raw(normalized, ['rev-parse', '--show-toplevel']);
  if (probe.code !== 0) {
    if (probe.error !== undefined) {
      throw new Error(probe.error);
    }
    if (startCommit !== undefined) {
      throw new Error('请选择含目标提交的本地 Git 仓库。');
    }
    return independentDirectory(git, id, normalized);
  }
  const repository = await realpath(probe.stdout.toString('utf8').trim());
  /*
   * **一个还没有任何提交的仓库，按非 Git 目录处理。**
   *
   * 隔离的基准是 HEAD，而这样的仓库根本没有 HEAD——`rev-parse HEAD` 会当场抛
   * `fatal: ambiguous argument 'HEAD'`，那句话随后原样落到用户屏幕上（实测：在一个刚
   * `git init` 的工作区里 @ 一位外部 Agent 说「你好」，回来的就是这一行）。
   *
   * 让它降级而不是失败，是因为**这条路本来就有这条降级**：上面那次 `--show-toplevel`
   * 探测判出"不是 Git 目录"时就是这么走的。"有 .git、零提交"与"没有 .git"手上都没有
   * 一个可当基准的提交，让前者失败、后者照跑，是一条说不出理由的分界。
   *
   * 代价如实记：这一档没有工作树、没有 diff、没有合入——与非 Git 目录逐字相同。
   * 用户在那个目录里提交一次之后，下一个任务就回到隔离那条路上。
   */
  const headProbe = await git.raw(repository, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  if (headProbe.code !== 0) {
    if (startCommit !== undefined) {
      throw new Error('请选择含目标提交的本地 Git 仓库。');
    }
    return independentDirectory(git, id, normalized);
  }
  const common = await git.text(repository, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  const commonDir = await realpath(common);
  const sourceHead = headProbe.stdout.toString('utf8').trim();
  if (startCommit !== undefined && startCommit !== sourceHead) {
    const commit = await git.raw(repository, [
      'rev-parse',
      '--verify',
      '--quiet',
      `${startCommit}^{commit}`,
    ]);
    if (commit.code !== 0 || commit.stdout.toString('utf8').trim() !== startCommit) {
      throw new Error('本地仓库没有目标提交。请先获取该提交，再重试修复。');
    }
  }
  const head = startCommit ?? sourceHead;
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
      ...(head === sourceHead ? {} : { sourceHead }),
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
    if (directory.isolated) {
      await mkdir(directory.cwd, { recursive: true });
      const actual = await realpath(directory.cwd);
      /*
       * macOS 的临时目录常以 `/var/...` 传入、却由 realpath 返回 `/private/var/...`。
       * 只规范化父目录并保留末级名字：既消除系统目录别名，又仍能识别任务目录本身
       * 被换成符号链接的情况。
       */
      const expected = path.join(
        await realpath(path.dirname(directory.cwd)),
        path.basename(directory.cwd),
      );
      const equal =
        process.platform === 'win32'
          ? actual.toLowerCase() === expected.toLowerCase()
          : actual === expected;
      if (!equal) {
        throw new Error('任务目录实际位置已变化，请重新创建任务。');
      }
    }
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
      (await git.text(baseline.repository, ['rev-parse', 'HEAD'])) !==
        (baseline.sourceHead ?? baseline.head) ||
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

function independentDirectory(git: GitCommands, id: string, project: string): ExecutionDirectory {
  const cwd = path.resolve(git.options.root, 'plain', digest(project).slice(0, 20), id);
  const relative = path.relative(project, cwd);
  if (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  ) {
    throw new Error('任务独立目录不能位于原项目内，请将应用数据目录设置在项目外。');
  }
  return { project, cwd, isolated: true };
}
