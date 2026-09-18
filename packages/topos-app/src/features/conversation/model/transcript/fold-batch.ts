import type { FoldBatch } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 记下这一帧收过了，交回折叠之后的那份去重集合。
 *
 * 单帧投递（没有 `batch`）照旧整份抄一遍，保持不可变。一整批帧在一次 reducer 调用里
 * 折完时，批内第一帧抄一次，此后在**这一批自己造出来的**那份上原地追加——理由与
 * 实测数字在 `FoldBatch` 上。
 */
export function seenWith(
  seen: ReadonlySet<string>,
  key: string,
  batch: FoldBatch | undefined,
): ReadonlySet<string> {
  if (batch?.seen !== undefined && batch.seen === seen) {
    return batch.seen.add(key);
  }
  const copied = new Set(seen).add(key);
  if (batch !== undefined) {
    batch.seen = copied;
  }
  return copied;
}
