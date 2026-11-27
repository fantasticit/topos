import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { digest, git, repositoryRoot } from './git-runner.js';

export async function repositoryStatus(context: PluginControlContext, workspaceId: string) {
  const root = await repositoryRoot(context, workspaceId);
  const status = await git(context, workspaceId, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
  ]);
  const working = await git(context, workspaceId, ['diff', '--binary', '--no-ext-diff']);
  const staged = await git(context, workspaceId, ['diff', '--cached', '--binary', '--no-ext-diff']);
  const head = await git(context, workspaceId, ['rev-parse', 'HEAD']);
  const untracked = [];
  let totalBytes = 0;
  for (const entry of status.split('\0').filter((x) => x.startsWith('?? '))) {
    const relative = entry.slice(3);
    const target = path.resolve(root, relative);
    if (!target.startsWith(root + path.sep) || (await realpath(target)) !== target) {
      throw new ControlError('PATH_CHANGED', '文件路径发生变化，请重新读取仓库。');
    }
    const info = await lstat(target);
    totalBytes += info.size;
    if (
      !info.isFile() ||
      info.size > 1024 * 1024 ||
      totalBytes > 8 * 1024 * 1024 ||
      untracked.length >= 1000
    ) {
      throw new ControlError(
        'OUTPUT_LIMIT',
        '未跟踪文件无法完整审查，请移出大型或特殊文件后重试。',
      );
    }
    untracked.push(`${relative}:${digest(await readFile(target))}`);
  }
  return {
    revision: digest(JSON.stringify([root, head, status, working, staged, untracked])),
    status,
    working,
    staged,
    head: head.trim(),
    untracked: untracked.map((x) => x.slice(0, x.lastIndexOf(':'))),
  };
}
export async function fresh(
  context: PluginControlContext,
  workspaceId: string,
  params: Record<string, unknown>,
) {
  const current = await repositoryStatus(context, workspaceId);
  if (current.revision !== requiredString(params, 'expectedRevision')) {
    throw new ControlError('STALE_SNAPSHOT', '仓库改动已变化，请刷新差异后重新确认。');
  }
  return current;
}
export function selectedPaths(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > 1000 ||
    value.some(
      (x) =>
        typeof x !== 'string' ||
        !x ||
        x.includes('\0') ||
        path.isAbsolute(x) ||
        x.split(/[\\/]/u).includes('..') ||
        x === '.git' ||
        x.startsWith('.git/'),
    )
  ) {
    throw new ControlError('INVALID_PARAMS', '文件选择无效，请重新选择仓库内文件。');
  }
  return value as string[];
}
export async function mutateRepository(
  context: PluginControlContext,
  method: string,
  workspaceId: string,
  params: Record<string, unknown>,
) {
  await fresh(context, workspaceId, params);
  if (method === 'repository.commit') {
    const message = requiredString(params, 'message');
    if (Buffer.byteLength(message) > 16384) {
      throw new ControlError('INVALID_PARAMS', '提交说明过长，请精简后重试。');
    }
    await git(context, workspaceId, ['commit', '-m', message]);
    return { commitOid: (await git(context, workspaceId, ['rev-parse', 'HEAD'])).trim() };
  }
  const paths = selectedPaths(params.paths);
  const command =
    method === 'repository.stage'
      ? ['add', '--', ...paths]
      : ['restore', '--staged', '--', ...paths];
  await git(context, workspaceId, command);
  return repositoryStatus(context, workspaceId);
}
