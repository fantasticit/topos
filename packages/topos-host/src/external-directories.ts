import { readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { listWorkspaceIds } from '@topos/core';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';

export async function externalDirectoriesFor(host: ToposHost, params: Record<string, unknown>) {
  const id = requiredString(params, 'workspaceId');
  if (!(await listWorkspaceIds(host.process, host.userId)).includes(id)) {
    throw new Error('请先选择有效工作区。');
  }
  const workspace = await host.workspaceOf(id);
  return browseExternalDirectories(workspace.scope.root, optionalString(params, 'path'));
}

/** 已认证用户主动浏览本机目录；只返回目录，不读取文件内容或创建工作区。 */
export async function browseExternalDirectories(initial: string, requested?: string) {
  const candidate = requested || initial;
  if (!path.isAbsolute(candidate)) {
    throw new Error('请选择有效的本机目录。');
  }
  try {
    const current = await realpath(candidate);
    const entries = await readdir(current, { withFileTypes: true });
    const directories = entries
      .filter((entry) => entry.isDirectory() && entry.name !== '.git')
      .sort((a, b) => a.name.localeCompare(b.name));
    const roots =
      process.platform === 'win32'
        ? (
            await Promise.all(
              'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(async (letter) => {
                const root = `${letter}:\\`;
                return (await stat(root).catch(() => undefined))?.isDirectory() ? root : undefined;
              }),
            )
          ).filter((root): root is string => root !== undefined)
        : ['/'];
    const locations = [...new Set([initial, os.homedir(), ...roots])].map((root) => ({
      path: root,
      name: path.basename(root) || root,
    }));
    return {
      path: current,
      parent: path.dirname(current) === current ? undefined : path.dirname(current),
      locations,
      directories: directories
        .slice(0, 500)
        .map((entry) => ({ name: entry.name, path: path.join(current, entry.name) })),
      truncated: directories.length > 500,
    };
  } catch {
    throw new Error('无法读取该目录，请选择其他目录或检查访问权限。');
  }
}
