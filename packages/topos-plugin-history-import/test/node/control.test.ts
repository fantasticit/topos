import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { expect, it } from 'vitest';
import { historyControl } from '@/node/control.js';
it('真实控制入口只读预览且在发布依赖缺席时阻止提交', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'history-control-'));
  const runtime = createProcessContext({ home, homedir: home });
  const call = (method: string, params = {}, userId = 'a') =>
    historyControl.handle({ home, runtime, userId }, method, params);
  try {
    await writeFile(
      path.join(home, 'history-import.jsonl'),
      JSON.stringify({ type: 'user', message: { role: 'user', content: '本机内容' } }),
    );
    const scan = (await call('history-import.scan', { sourceId: 'claude', directory: home })) as {
      items: { id: string }[];
    };
    const preview = (await call('history-import.preview', { candidateId: scan.items[0]!.id })) as {
      previewId: string;
    };
    await expect(
      call('history-import.preview', { candidateId: scan.items[0]!.id }, 'b'),
    ).rejects.toThrow();
    await expect(
      call('history-import.commit', { previewId: preview.previewId, requestId: 'one' }),
    ).rejects.toThrow();
    await call('history-import.cancel');
    await expect(
      call('history-import.preview', { candidateId: scan.items[0]!.id }),
    ).rejects.toThrow();
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
