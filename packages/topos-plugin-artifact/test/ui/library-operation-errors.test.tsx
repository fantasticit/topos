import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LibraryPane } from '@/ui/AppLibrary.js';
import type { LibraryRow } from '@/ui/contracts.js';
afterEach(cleanup);
const file = (id: string): LibraryRow => ({
  id,
  name: `${id}.txt`,
  kind: 'document',
  status: 'available',
  bytes: 1,
  createdAt: 1,
  mediaType: 'text/plain',
  sessionId: 's1',
});
it('预览或揭示失败都显示可见错误，不产生未处理拒绝', async () => {
  const failure = vi.fn(async () => {
    throw new Error('unavailable');
  });
  render(<LibraryPane items={[file('a')]} onRetrieve={failure} onReveal={failure} />);
  fireEvent.click(document.querySelector('[data-library-id="a"]')!);
  await waitFor(() => expect(document.querySelector('[data-library-error]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-library-reveal="a"]')!);
  await waitFor(() => expect(failure).toHaveBeenCalledTimes(2));
});
it('后点的文件先返回时，先点文件的迟到结果不能覆盖当前预览', async () => {
  let finish!: (value: { mediaType: string; bytes: string }) => void;
  const pending = new Promise<{ mediaType: string; bytes: string }>((resolve) => {
    finish = resolve;
  });
  render(
    <LibraryPane
      items={[file('a'), file('b')]}
      onRetrieve={(id) =>
        id === 'a' ? pending : Promise.resolve({ mediaType: 'text/plain', bytes: btoa('b') })
      }
    />,
  );
  fireEvent.click(document.querySelector('[data-library-id="a"]')!);
  fireEvent.click(document.querySelector('[data-library-id="b"]')!);
  await waitFor(() => expect(document.querySelector('[data-preview-id="b"]')).not.toBeNull());
  await act(async () => finish({ mediaType: 'text/plain', bytes: btoa('a') }));
  expect(document.querySelector('[data-preview-id="b"]')).not.toBeNull();
  expect(document.querySelector('[data-preview-id="a"]')).toBeNull();
});
