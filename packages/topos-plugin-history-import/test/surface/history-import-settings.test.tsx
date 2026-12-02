import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HistoryImportSettings } from '@/surface/HistoryImportSettings.js';
afterEach(cleanup);
it('真实来源、目录选择、扫描与消息预览贯通，缺发布端不提交', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'history-import.sources') {
      return [{ id: 'codex', label: 'Codex', format: 'JSONL', availability: 'available' }];
    }
    if (method === 'history-import.scan') {
      return { items: [{ id: 'candidate', name: 'session.jsonl', bytes: 1 }] };
    }
    return {
      previewId: 'preview',
      publisher: 'unavailable',
      history: {
        messages: [{ key: 'message', role: 'user', text: '原始问题' }],
        evidence: [],
        losses: [],
      },
    };
  });
  const call = vi.fn(async () => ({ path: '/tmp/history' }));
  render(<HistoryImportSettings client={{ callControl, call }} />);
  await waitFor(() => expect(callControl).toHaveBeenCalledWith('history-import.sources', {}));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '来源工具' }));
  fireEvent.click(
    await screen.findByText('Codex', { selector: '.ant-select-item-option-content' }),
  );
  fireEvent.click(screen.getByRole('button', { name: '选择目录' }));
  await waitFor(() =>
    expect((screen.getByLabelText('授权目录路径') as HTMLInputElement).value).toBe('/tmp/history'),
  );
  fireEvent.click(screen.getByRole('button', { name: '扫描历史' }));
  fireEvent.click(await screen.findByRole('button', { name: '预览消息' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('history-import.preview', {
      candidateId: 'candidate',
    }),
  );
  expect(call).toHaveBeenCalledWith('folder.pick', {});
  expect(callControl.mock.calls.some(([method]) => method === 'history-import.commit')).toBe(false);
  expect(
    (await screen.findByRole('button', { name: '导入独立副本' })).hasAttribute('disabled'),
  ).toBe(true);
});
