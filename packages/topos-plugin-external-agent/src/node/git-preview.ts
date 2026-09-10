import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readlink } from 'node:fs/promises';
import path from 'node:path';
import type { DifferencePreview, ExecutionDirectory, FileDifference } from '../workspace.js';
import { digest, GitCommands } from './git.js';
import { gitTarget } from './git-target.js';

const MAX_PREVIEW = 512 * 1024;
async function fileContent(root: string, file: string) {
  const resolved = path.resolve(root, file);
  const relative = path.relative(root, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Git 文件路径越界。');
  }
  try {
    const info = await lstat(resolved);
    if (info.isSymbolicLink()) {
      const text = await readlink(resolved);
      return {
        hash: digest(text),
        bytes: Buffer.byteLength(text),
        binary: false,
        text,
        mode: info.mode,
        truncated: false,
      };
    }
    if (!info.isFile()) {
      throw new Error('差异包含无法作为普通文件审阅的目录，请先处理后重试。');
    }
    const hash = createHash('sha256');
    const chunks: Buffer[] = [];
    let sampled = 0;
    let binary = false;
    for await (const chunk of createReadStream(resolved)) {
      const buffer = chunk as Buffer;
      hash.update(buffer);
      binary ||= buffer.includes(0);
      if (sampled < MAX_PREVIEW) {
        chunks.push(buffer.subarray(0, MAX_PREVIEW - sampled));
        sampled += buffer.length;
      }
    }
    return {
      hash: hash.digest('hex'),
      bytes: info.size,
      binary,
      text: Buffer.concat(chunks).toString('utf8'),
      mode: info.mode,
      truncated: info.size > MAX_PREVIEW,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error;
    }
    return { hash: digest(''), bytes: 0, binary: false, text: '', mode: 0, truncated: false };
  }
}
async function changedFiles(git: GitCommands, root: string, base: string) {
  const raw = (await git.run(root, ['diff', '--name-status', '-z', '--no-renames', base, '--']))
    .toString('utf8')
    .split('\0');
  const changes = new Map<string, string>();
  for (let index = 0; index + 1 < raw.length; index += 2) {
    changes.set(raw[index + 1]!, raw[index]!);
  }
  const untracked = (await git.run(root, ['ls-files', '--others', '--exclude-standard', '-z']))
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  for (const file of untracked) {
    changes.set(file, 'A');
  }
  const numstat = (await git.run(root, ['diff', '--numstat', '-z', '--no-renames', base, '--']))
    .toString('utf8')
    .split('\0');
  const binary = new Set(
    numstat.filter((entry) => entry.startsWith('-\t-\t')).map((entry) => entry.slice(4)),
  );
  return { changes, binary, untracked };
}
const FILE_STATUS: Readonly<Record<string, string>> = {
  A: 'added',
  D: 'deleted',
  M: 'modified',
  T: 'type-changed',
};

export async function gitDifference(
  git: GitCommands,
  directory: ExecutionDirectory,
  selected?: string,
): Promise<DifferencePreview> {
  const baseline = directory.git;
  if (baseline === undefined) {
    throw new Error('当前任务不使用 Git 工作树，无法查看 Git 差异。');
  }
  const root = baseline.worktree;
  const head = await git.text(root, ['rev-parse', 'HEAD']);
  if ((await git.branch(root)) !== baseline.taskBranch) {
    throw new Error('任务分支已变化，请先恢复原任务分支。');
  }
  const changed = await changedFiles(git, root, baseline.head);
  const files: FileDifference[] = [];
  const hashes: string[] = [];
  const extra: string[] = [];
  const displayFiles: string[] = [];
  let truncated = false;
  for (const [file, status] of [...changed.changes].sort(([a], [b]) => a.localeCompare(b))) {
    const content = await fileContent(root, file);
    const binary = content.binary || changed.binary.has(file);
    const bytes =
      status === 'D'
        ? Number(await git.text(root, ['cat-file', '-s', `${baseline.head}:${file}`]))
        : content.bytes;
    hashes.push(JSON.stringify({ file, status, hash: content.hash, mode: content.mode }));
    files.push({ path: file, status: FILE_STATUS[status] ?? status, binary, bytes });
    truncated ||= content.truncated;
    if (binary) {
      extra.push(`二进制文件：${file}（${bytes} 字节）`);
    } else if (changed.untracked.includes(file)) {
      extra.push(`新文件：${file}\n${content.text}`);
    } else if (content.truncated || displayFiles.length >= 200) {
      truncated = true;
      extra.push(`文件过长或过多，请在工作树中审阅：${file}`);
    } else {
      displayFiles.push(file);
    }
  }
  const target = await gitTarget(git, baseline, selected);
  const fingerprint = digest(JSON.stringify({ head, base: baseline.head, hashes, target }));
  const display =
    displayFiles.length === 0
      ? ''
      : await git.text(root, [
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--no-renames',
          baseline.head,
          '--',
          ...displayFiles,
        ]);
  const all = [display, ...extra].join('\n');
  return {
    fingerprint,
    targetHead: target.targetHead,
    ...(target.targetBranch === undefined ? {} : { targetBranch: target.targetBranch }),
    availableBranches: target.branches,
    detachedTarget: target.originalBranch === undefined,
    cleanTarget: target.cleanTarget,
    files,
    patch: all.slice(0, MAX_PREVIEW),
    truncated: truncated || all.length > MAX_PREVIEW,
  };
}
