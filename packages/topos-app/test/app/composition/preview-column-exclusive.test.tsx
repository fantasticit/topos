/** 固定浏览器与文件预览各有标签；切换正文不再销毁另一格的状态。 */
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';
import type { ConversationFilePorts } from '@/app/composition/use-conversation-files.js';
import { asFileEntry } from '@/../test/fixtures/file-entries';

const notices = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn() }));
vi.mock('@/shared/ui/app-statics.js', () => ({ appMessage: () => notices }));

const SESSION = 's1';
const PAGE = { sessionId: SESSION, url: 'http://127.0.0.1:56417/', opened: 1 };
const ROW = asFileEntry({
  id: 'a1',
  name: 'report.md',
  kind: 'document',
  bytes: 12,
  createdAt: 1,
  sessionId: SESSION,
  workspaceId: 'w1',
  mediaType: 'text/markdown',
});
const READ = async () => ({ mediaType: 'text/markdown', bytes: '' });
const FILE_ACTIONS = {
  sources: [],
  refOf: () => undefined,
  entryOf: () => undefined,
  retrieve: READ,
  thumbnail: async () => ({ state: 'none' as const }),
  read: READ,
  readOriginal: READ,
  canDownloadOriginal: () => false,
  explain: async () => undefined,
  canReveal: () => false,
  reveal: async () => undefined,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function navigation(fileActions: ConversationFilePorts = FILE_ACTIONS) {
  return renderHook(() =>
    useWorkspaceNavigation({
      files: [ROW],
      pagePreview: PAGE,
      fileActions,
      onStop: () => undefined,
      current: undefined,
      state: { ...initialState(), currentSessionId: SESSION, route: 'transcript' },
      dispatch: () => undefined,
      onNew: () => undefined,
    }),
  );
}

describe('浏览器与文件预览的状态共存', () => {
  it('缺省立的是网页那一格', () => {
    const { result } = navigation();

    expect(result.current.visiblePage?.url).toBe(PAGE.url);
  });

  it('用户打开文件后仍保留浏览器地址', async () => {
    const { result } = navigation();

    await act(async () => {
      result.current.openFileEntry(ROW);
    });

    expect(result.current.visiblePage?.url).toBe(PAGE.url);
    expect(result.current.visiblePreview?.id).toBe(ROW.id);
  });

  it('慢速文件在延时后显示稳定预览占位，快速文件不闪现占位', async () => {
    vi.useFakeTimers();
    let finish: ((value: { mediaType: string; bytes: string }) => void) | undefined;
    const read = () =>
      new Promise<{ mediaType: string; bytes: string }>((resolve) => {
        finish = resolve;
      });
    try {
      const { result } = navigation({ ...FILE_ACTIONS, read });
      act(() => result.current.openFileEntry(ROW));
      act(() => vi.advanceTimersByTime(179));
      expect(result.current.visiblePending).toBeNull();
      act(() => vi.advanceTimersByTime(1));
      expect(result.current.visiblePending).toBe(ROW.name);
      await act(async () => finish?.({ mediaType: 'text/markdown', bytes: '' }));
      expect(result.current.visiblePending).toBeNull();
      expect(result.current.visiblePreview?.id).toBe(ROW.id);
      const fast = navigation();
      await act(async () => fast.result.current.openFileEntry(ROW));
      act(() => vi.advanceTimersByTime(180));
      expect(fast.result.current.visiblePending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  it('对话文件读取抛错时显示失败提示，不把它解释为文件可用', async () => {
    const explain = vi.fn(FILE_ACTIONS.explain);
    const { result } = navigation({
      ...FILE_ACTIONS,
      read: async () => Promise.reject(new Error('private/internal/path')),
      explain,
    });
    act(() => result.current.openFileEntry(ROW));
    await waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
    expect(explain).not.toHaveBeenCalled();
    expect(result.current.visiblePreview).toBeNull();
    expect(result.current.activeExplanation).toBeNull();
    expect(result.current.visiblePending).toBeNull();
  });
  it('对话文件说明也读取失败时收敛到失败提示', async () => {
    const { result } = navigation({
      ...FILE_ACTIONS,
      read: async () => undefined,
      explain: async () => Promise.reject(new Error('private/internal/path')),
    });
    act(() => result.current.openFileEntry(ROW));
    await waitFor(() => expect(notices.error).toHaveBeenCalledOnce());
    expect(result.current.visiblePending).toBeNull();
  });
});
