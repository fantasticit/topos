import { readdir, unlink } from 'node:fs/promises';
import path from 'node:path';

import { boundedPool, settleAll } from './bounded-concurrency.js';

const SOURCE_MAP = /\.(?:[cm]?js|css|d\.[cm]?ts)\.map$/u;

/** 只处理暂存副本中有对应编译文件的调试映射；普通 .map 数据与类型声明仍随包分发。 */
export async function pruneSourceMaps(root: string): Promise<void> {
  const pool = boundedPool(16);
  const visit = async (directory: string): Promise<void> => {
    const entries = await pool.run(() => readdir(directory, { withFileTypes: true }));
    const files = new Set(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
    await settleAll(
      entries.map(async (entry) => {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await visit(full);
        } else if (
          entry.isFile() &&
          SOURCE_MAP.test(entry.name) &&
          files.has(entry.name.slice(0, -'.map'.length))
        ) {
          await pool.run(() => unlink(full));
        }
      }),
    );
  };
  await visit(root);
}
