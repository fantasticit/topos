import { mkdtemp, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it, vi } from 'vitest';
import { HistoryImporter } from '@/node/importer.js';
it('只读扫描与预览经过来源重验，发布端缺席不创建任务，取消使旧候选失效', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'history-adapter-'));
  try {
    const file = path.join(root, 'session.jsonl');
    const content = JSON.stringify({
      type: 'user',
      message: { role: 'user', content: '历史正文' },
    });
    await writeFile(file, content);
    await symlink(file, path.join(root, 'link.jsonl'));
    const publish = vi.fn(async () => ({ sessionId: 'new-session' }));
    const importer = new HistoryImporter({ publish });
    const scan = await importer.scan('claude', root);
    expect(scan.items).toHaveLength(1);
    const preview = await importer.preview(scan.items[0]!.id);
    expect(await importer.commit(preview.previewId, 'request')).toEqual({
      sessionId: 'new-session',
    });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(await readFile(file, 'utf8')).toBe(content);
    await writeFile(file, `${content}\n${content}`);
    await expect(importer.commit(preview.previewId, 'request')).rejects.toThrow();
    expect(publish).toHaveBeenCalledTimes(1);
    importer.cancel();
    await expect(importer.preview(scan.items[0]!.id)).rejects.toThrow();
    const missing = new HistoryImporter();
    const next = await missing.scan('claude', root);
    const waiting = await missing.preview(next.items[0]!.id);
    await expect(missing.commit(waiting.previewId, 'another')).rejects.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
