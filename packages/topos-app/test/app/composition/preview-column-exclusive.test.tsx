/** 固定浏览器与文件预览各有标签；切换正文不再销毁另一格的状态。 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';
import { asFileEntry } from '@/../test/fixtures/file-entries';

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
  explain: async () => undefined,
  canReveal: () => false,
  reveal: async () => undefined,
};

afterEach(() => {
  cleanup();
});

function navigation() {
  return renderHook(() =>
    useWorkspaceNavigation({
      files: [ROW],
      pagePreview: PAGE,
      fileActions: FILE_ACTIONS,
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
});
