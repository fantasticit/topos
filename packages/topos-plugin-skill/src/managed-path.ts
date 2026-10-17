import path from 'node:path';

import { ControlError } from '@topos/core/plugin-control';

/** 删除目标必须是受管根目录之内的**真子目录**；根本身、根之外与跨盘符都拒绝。 */
export function assertInsideManagedRoot(root: string, directory: string): void {
  const relative = path.relative(path.resolve(root), path.resolve(directory));
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new ControlError('CONTRACT', '拒绝删除不在受管目录中的内容。');
  }
}
