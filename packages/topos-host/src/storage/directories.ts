import { randomUUID } from 'node:crypto';
import { access, constants, mkdir, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProcessContext } from '@topos/core';
import { HostError } from '../errors.js';
import { readStoragePreferences } from './preferences.js';

export async function validateStorageDirectory(
  runtime: ProcessContext,
  candidate: unknown,
): Promise<string> {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate) || candidate.includes('\0')) {
    throw new HostError('STORAGE_DIRECTORY', '文件位置无效，请选择完整的本机目录。');
  }
  const resolved = await realpath(candidate).catch(() => undefined);
  const home = await realpath(runtime.home).catch(() => path.resolve(runtime.home));
  const info = resolved === undefined ? undefined : await stat(resolved).catch(() => undefined);
  if (
    !resolved ||
    resolved === home ||
    resolved.startsWith(`${home}${path.sep}`) ||
    !info?.isDirectory()
  ) {
    throw new HostError(
      'STORAGE_DIRECTORY',
      '该位置不可用或属于受保护的数据目录，请选择其他目录。',
    );
  }
  try {
    await access(resolved, constants.R_OK | constants.W_OK);
    const probe = path.join(resolved, `.topos-write-${randomUUID()}`);
    await writeFile(probe, '', { flag: 'wx', mode: 0o600 });
    await unlink(probe);
  } catch {
    throw new HostError('STORAGE_DIRECTORY', '无法写入所选目录，请检查权限或选择其他位置。');
  }
  return resolved;
}

export async function resolveNewTaskLocation(
  runtime: ProcessContext,
  userId: string,
  id: string,
): Promise<string | undefined> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id)) {
    throw new HostError('STORAGE_INVALID', '新任务位置无法确定，请重新创建任务。');
  }
  const directory = (await readStoragePreferences(runtime.docs, userId)).directories.dialogue;
  return directory === undefined
    ? undefined
    : path.join(await validateStorageDirectory(runtime, directory), id);
}

export async function createRecommendedProjectDirectory(
  runtime: ProcessContext,
  userId: string,
  id: string,
): Promise<string | undefined> {
  const directory = (await readStoragePreferences(runtime.docs, userId)).directories.projects;
  if (directory === undefined) {
    return undefined;
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id)) {
    throw new HostError('STORAGE_INVALID', '项目位置无效，请重新创建工作区。');
  }
  const target = path.join(await validateStorageDirectory(runtime, directory), id);
  await mkdir(target, { mode: 0o700 });
  return target;
}
