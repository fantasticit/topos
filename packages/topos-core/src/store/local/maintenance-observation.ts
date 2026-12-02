import { readFile, stat } from 'node:fs/promises';
import { writeFileAtomic } from './atomic-write.js';

function log(fields: Record<string, unknown>): void {
  try {
    process.stderr.write(
      `${JSON.stringify({ event: 'storage.maintenance', pid: process.pid, ...fields })}\n`,
    );
  } catch {
    // 观测不能影响互斥、恢复或交还路径。
  }
}

export async function observeMaintenance<T>(phase: string, task: () => Promise<T>): Promise<T> {
  const started = performance.now();
  let completed = false;
  log({ phase: `${phase}.start` });
  try {
    const result = await task();
    completed = true;
    return result;
  } finally {
    log({ phase: `${phase}.end`, elapsedMs: performance.now() - started, completed });
  }
}

/** owner 为旁路诊断材料，允许陈旧；绝不用于判活、抢锁或改变租约。 */
export function fileLockObservation() {
  let started = performance.now();
  return async (phase: string, lockfilePath: string): Promise<void> => {
    try {
      const ownerFile = `${lockfilePath}.owner.json`;
      if (phase === 'acquire.end') {
        await writeFileAtomic(ownerFile, JSON.stringify({ pid: process.pid }));
      }
      const info = await stat(lockfilePath).catch(() => undefined);
      const owner = await readFile(ownerFile, 'utf8').catch(() => '{}');
      const metadata = JSON.parse(owner) as { pid?: unknown };
      log({
        phase: `lock.${phase}`,
        elapsedMs: performance.now() - started,
        holderPid: info && typeof metadata.pid === 'number' ? metadata.pid : null,
        mtimeMs: info?.mtimeMs ?? null,
        ownerMetadataAdvisory: true,
      });
      started = performance.now();
    } catch {
      // 元数据缺失或写失败只使本条观测缺失，不影响锁语义。
    }
  };
}
