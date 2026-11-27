import { expect, it, vi } from 'vitest';
import { HistoryController } from '@/surface/history-controller.js';
it('提交只消费当前预览；发布端缺席时不发出提交请求', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'history-import.scan') {
      return { items: [{ id: 'candidate', name: 'session.jsonl', bytes: 1 }] };
    }
    return {
      previewId: 'preview',
      publisher: 'unavailable',
      history: { messages: [], evidence: [], losses: [] },
    };
  });
  const controller = new HistoryController({ callControl });
  await controller.scan('codex', '/tmp/history');
  await controller.preview('candidate');
  expect(callControl).toHaveBeenCalledWith('history-import.preview', { candidateId: 'candidate' });
  expect(await controller.commit()).toBe(false);
  expect(callControl.mock.calls.some(([method]) => method === 'history-import.commit')).toBe(false);
});
it('取消使迟到的扫描结果失效，不重新恢复旧候选', async () => {
  let finish!: (value: unknown) => void;
  const callControl = vi.fn(async (method: string) =>
    method === 'history-import.scan'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : { phase: 'cancelled' },
  );
  const controller = new HistoryController({ callControl });
  const scan = controller.scan('codex', '/tmp/history');
  await controller.cancel();
  finish({ items: [{ id: 'old', name: 'old.jsonl', bytes: 1 }] });
  await scan;
  expect(controller.getSnapshot().items).toHaveLength(0);
  expect(controller.getSnapshot().pending).toBe(false);
});
