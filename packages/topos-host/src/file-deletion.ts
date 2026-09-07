import { lstat, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { HostError } from './errors.js';

/** 删除宿主指定目录下的单个文件；前端不能指定绝对路径或递归删除。 */
export async function deleteWorkspaceFile(
  workspaceRoot: string,
  directory: string,
  relative: string,
  confirmed: unknown,
): Promise<void> {
  if (confirmed !== true) {
    throw new HostError('DELETE_CONFIRMATION_REQUIRED', '尚未确认删除。请确认文件后重试。');
  }
  const parts = relative.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..' || /[\\:\0]/.test(part))) {
    throw new HostError('DELETE_INVALID_PATH', '文件路径无效，无法删除。请刷新列表后重试。');
  }
  let target = await realpath(workspaceRoot);
  const segments = [directory, ...parts];
  for (const [index, segment] of segments.entries()) {
    target = path.join(target, segment);
    const info = await lstat(target);
    const last = index === segments.length - 1;
    if (info.isSymbolicLink() || (last ? !info.isFile() : !info.isDirectory())) {
      throw new HostError(
        'DELETE_UNSUPPORTED_FILE',
        '该路径不是普通文件或包含符号链接，无法删除。请在文件管理器中检查。',
      );
    }
  }
  await unlink(target);
}
