import path from 'node:path';

/** Work owner 拥有的工作区目录；既有工作区继续沿用这份稳定磁盘格式。 */
export const WORK_DIRECTORY_NAME = 'work';

/** Work owner 由工作区目录派生自己的持久化根。 */
export function workRootOf(workspaceDir: string): string {
  return path.join(workspaceDir, WORK_DIRECTORY_NAME);
}
