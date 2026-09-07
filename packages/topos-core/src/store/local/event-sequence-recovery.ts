/** 仅供显式允许重排的流冷启动恢复；调用方必须持有流的跨进程租约。 */
import { createHash } from 'node:crypto';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './atomic-write.js';
import { parseSegmentIndex } from './segment-file.js';

function resequence(original: string): string | undefined {
  if (!original.endsWith('\n')) {
    return undefined;
  }
  let maximum = 0;
  let changed = false;
  const lines = original.slice(0, -1).split('\n');
  const repaired: string[] = [];
  for (const [index, line] of lines.entries()) {
    // 只处理本实现写出的信封，保留载荷及其余字节，不重新序列化事实。
    const prefix = /^\{"seq":([1-9]\d*),"value":/.exec(line);
    if (prefix === null) {
      return undefined;
    }
    let record: { seq: number; value?: unknown };
    try {
      record = JSON.parse(line) as typeof record;
    } catch {
      return undefined;
    }
    const seq = Number(prefix[1]);
    if (
      !Number.isSafeInteger(seq) ||
      record.seq !== seq ||
      !Object.hasOwn(record, 'value') ||
      seq > maximum + 1
    ) {
      return undefined;
    }
    maximum = Math.max(maximum, seq);
    changed ||= seq !== index + 1;
    repaired.push(line.replace(/^\{"seq":\d+,/, `{"seq":${index + 1},`));
  }
  return changed ? `${repaired.join('\n')}\n` : undefined;
}

async function syncDirectory(dir: string): Promise<void> {
  // Windows 的 Node 文件 API 不支持目录句柄同步；文件内容仍经 fsync，替换走原子 rename。
  // POSIX 还必须同步目录项，否则断电可能丢失已返回成功的备份名称。
  if (process.platform === 'win32') {
    return;
  }
  const handle = await open(dir, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function recoverDuplicateSequences(dir: string): Promise<boolean> {
  const names = (await readdir(dir)).filter((name) => parseSegmentIndex(name) !== undefined);
  // 多分片原子恢复需要独立事务协议；这里不冒险留下部分改写的流。
  if (names.length !== 1 || names[0] !== 'events-00000.jsonl') {
    return false;
  }
  const file = path.join(dir, names[0]);
  const stamp = await lstat(file);
  if (!stamp.isFile() || stamp.size > 64 * 1024 * 1024) {
    return false;
  }
  const bytes = await readFile(file);
  const original = bytes.toString('utf8');
  if (!Buffer.from(original).equals(bytes)) {
    return false;
  }
  const repaired = resequence(original);
  if (repaired === undefined) {
    return false;
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  const backup = path.join(dir, '.recovery', `sequence-v1-${digest}.jsonl`);
  await writeFileAtomic(backup, original);
  await syncDirectory(path.dirname(backup));
  await syncDirectory(dir);
  // 备份成功且再次确认原文件未变化才替换；失败时保留原件并向上报告。
  if (!(await readFile(file)).equals(bytes)) {
    return false;
  }
  await writeFileAtomic(file, repaired);
  await syncDirectory(dir);
  return true;
}
