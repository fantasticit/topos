import { createHash } from 'node:crypto';
import { mkdtemp, rm, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { MediaTransfer } from '@/media-transfer.js';
it('顺序分块、整体摘要与取消在同一用户私有暂存内校验', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'media-transfer-'));
  const bytes = Buffer.from('真实媒体内容');
  const transfer = new MediaTransfer(root);
  try {
    const first = await transfer.begin(
      bytes.length,
      createHash('sha256').update(bytes).digest('hex'),
    );
    await expect(transfer.append(first.id, 1, bytes.toString('base64'))).rejects.toThrow();
    await transfer.append(first.id, 0, bytes.toString('base64'));
    const result = await transfer.finish(first.id, async (source) => {
      const all = [];
      for await (const chunk of source) {
        all.push(chunk);
      }
      return Buffer.concat(all);
    });
    expect(result).toEqual(bytes);
    expect(await readdir(root)).toEqual([]);
    const second = await transfer.begin(2, '0'.repeat(64));
    await transfer.append(second.id, 0, Buffer.from('ab').toString('base64'));
    await expect(transfer.finish(second.id, async () => undefined)).rejects.toThrow();
    expect(await readdir(root)).toEqual([]);
    const third = await transfer.begin(3, '0'.repeat(64));
    await transfer.cancel(third.id);
    await expect(transfer.append(third.id, 0, 'YQ==')).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
