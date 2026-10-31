import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useConversationInspector } from '@/app/composition/ConversationInspector.js';

afterEach(cleanup);

const view = {
  visiblePreview: null,
  visiblePending: null,
  visiblePage: null,
  dismissPagePreview: vi.fn(),
  openFileEntry: vi.fn(),
  setTranscriptPreview: vi.fn(),
};

function filesWith(seq: number) {
  return {
    browser: undefined,
    workspaceId: 'w1',
    onClose: vi.fn(),
    request: { path: 'out/a.png', seq },
  };
}

describe('右栏：正文里的文件链接切到「工作区文件」', () => {
  it('文件栏已开着、用户停在别的页签时，新的打开请求把页签切回来', () => {
    const { result, rerender } = renderHook(
      ({ seq }: { seq: number }) =>
        useConversationInspector({
          sessionId: 's1',
          workspaceFiles: filesWith(seq),
          view,
          onOpenWorkspaceFiles: vi.fn(),
        }),
      { initialProps: { seq: 1 } },
    );
    expect(result.current.activeTab).toBe('files');
    act(() => result.current.selectTab('monitor'));
    expect(result.current.activeTab).toBe('monitor');
    rerender({ seq: 2 });
    expect(result.current.activeTab).toBe('files');
    expect(result.current.visible).toBe(true);
  });
});
