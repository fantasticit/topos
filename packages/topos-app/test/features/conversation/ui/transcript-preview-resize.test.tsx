import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useTranscriptPreviewResize } from '@/features/conversation/ui/transcript-preview-resize.js';

afterEach(cleanup);
it('键盘调整结束才发布比例，重置恢复测量值并保留工作面实例', async () => {
  const commit = vi.fn();
  const mounted = vi.fn();
  function Pane({ revision }: { revision: number }) {
    const resize = useTranscriptPreviewResize(revision, commit);
    return (
      <div
        ref={(node) => {
          if (node) {
            Object.defineProperty(node, 'clientWidth', { configurable: true, value: 1000 });
          }
          resize.contentRef(node);
        }}
      >
        {resize.handle}
        <div
          ref={(node) => {
            if (node) {
              Object.defineProperty(node, 'clientWidth', { configurable: true, value: 450 });
            }
            resize.paneRef(node);
          }}
        >
          <input onChange={mounted} aria-label="工作面输入" defaultValue="" />
        </div>
      </div>
    );
  }
  const view = render(<Pane revision={0} />);
  const input = screen.getByRole('textbox');
  fireEvent.change(input, { target: { value: '未保存内容' } });
  fireEvent.keyDown(screen.getByRole('separator'), { key: 'Home' });
  expect(commit).not.toHaveBeenCalled();
  fireEvent.keyUp(screen.getByRole('separator'), { key: 'Home' });
  expect(commit).toHaveBeenCalledWith(360, 1000);
  view.rerender(<Pane revision={1} />);
  await waitFor(() =>
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe('450'),
  );
  expect(screen.getByRole('textbox')).toBe(input);
  expect((input as HTMLInputElement).value).toBe('未保存内容');
});
