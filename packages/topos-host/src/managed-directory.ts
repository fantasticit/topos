import { rm } from 'node:fs/promises';
import path from 'node:path';

import { HostError } from './errors.js';

/** 递归删除只能落在已知受管根目录内，避免路径输入扩大删除范围。 */
export async function removeManagedDirectory(root: string, child: string): Promise<void> {
  if (!isManagedDirectory(root, child)) {
    throw new HostError('CONTRACT', '拒绝删除不在受管目录中的内容。');
  }
  await rm(path.resolve(child), { recursive: true });
}

export function isManagedDirectory(root: string, child: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(child));
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}
