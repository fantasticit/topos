/**
 * **预览区同一时刻只立一格**（`ux-design-principles` §4.1，spec 场景 7）。
 *
 * 网页那一格排在文件预览前面（它是刚发生的事），因此用户**主动**去开一份文件时，
 * 网页必须让位——不让的话用户点了文件却什么都没发生，而没有任何一处会报错。
 *
 * §4.1 记着的那次事故与这里同形：互斥逻辑盯错了状态、判据恒假、一次都没触发，
 * 而组件孤立态的用例全绿。独立评审实测过：把让位那一句整行删掉，全包 3312 条一条不红。
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceNavigation } from '@/app/composition/use-workspace-navigation.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

const SESSION = 's1';
const PAGE = { sessionId: SESSION, url: 'http://127.0.0.1:56417/', opened: 1 };
const ROW = {
  id: 'a1',
  name: 'report.md',
  kind: 'document',
  bytes: 12,
  createdAt: 1,
  sessionId: SESSION,
  workspaceId: 'w1',
  mediaType: 'text/markdown',
} as unknown as LibraryRow;

afterEach(() => {
  cleanup();
});

function navigation() {
  return renderHook(() =>
    useWorkspaceNavigation({
      library: [ROW],
      pagePreview: PAGE,
      onRetrieve: async () => ({ mediaType: 'text/markdown', bytes: '' }),
      onStop: () => undefined,
      current: undefined,
      state: { ...initialState(), currentSessionId: SESSION, route: 'transcript' },
      dispatch: () => undefined,
      onNew: () => undefined,
    }),
  );
}

describe('预览列的互斥', () => {
  it('缺省立的是网页那一格', () => {
    const { result } = navigation();

    expect(result.current.visiblePage?.url).toBe(PAGE.url);
  });

  it('用户去开一份文件时，网页那一格让位', async () => {
    const { result } = navigation();

    await act(async () => {
      result.current.openArtifactRow(ROW);
    });

    expect(result.current.visiblePage).toBeNull();
  });
});
