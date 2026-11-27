import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { StoreError } from '../types.js';
import { writeFileAtomic } from './atomic-write.js';
const instance = randomUUID();
const registered = new Set<string>();
/** 每个本机运行时在首次访问前登记。进程退出后记录自然失效，不借用会话锁。 */
export async function registerStorageParticipant(root: string): Promise<void> {
  if (registered.has(root)) {
    return;
  }
  await writeFileAtomic(
    path.join(root, 'storage-maintenance', 'participants', `${instance}.json`),
    JSON.stringify({ schemaVersion: 1, pid: process.pid, instance }),
  );
  registered.add(root);
}
export async function assertNoOtherStorageParticipant(root: string): Promise<void> {
  const directory = path.join(root, 'storage-maintenance', 'participants');
  const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  });
  for (const name of names.filter((value) => value.endsWith('.json'))) {
    const record = JSON.parse(await readFile(path.join(directory, name), 'utf8')) as {
      schemaVersion: number;
      pid: number;
    };
    if (record.schemaVersion !== 1 || !Number.isSafeInteger(record.pid) || record.pid < 1) {
      throw new StoreError('WRITE_CONFLICT', '其他本机运行时的状态无法核对，已停止清理。');
    }
    if (record.pid !== process.pid && isAlive(record.pid)) {
      throw new StoreError(
        'WRITE_CONFLICT',
        '另一个本机运行时仍在使用数据，请退出该运行时后重新安排清理。',
      );
    }
  }
}
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
