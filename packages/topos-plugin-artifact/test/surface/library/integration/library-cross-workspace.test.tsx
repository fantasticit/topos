/**
 * **「我的文件」是跨工作区的一页，行上每一条问路都必须带着出处走。**
 *
 * 宿主在分派任何 `library.*` 之前先取工作区：参数里没有 `workspaceId` 时它落到
 * 当前选中的那个，于是拿 A 的资料库去查
 * B 的产物 id——查不到，抛 `LIBRARY_MISSING`，而界面上这一路一个字都不说。
 * 用户看到的就是"点了没反应"，且只有别处的那几行没反应。
 *
 * 三条**分别**验：预览走 `library.retrieve`，打开位置走 `library.reveal`，已清理那一行
 * 去问的解释走 `library.explain`。它们是三条各自独立的问路，一条修好证明不了另一条——
 * 实测也确实如此：前两条修好之后，把 `explain` 那一格的出处摘掉，用例一条都不红。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/surface/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/surface/library/model/library-row.js';
import { LibrarySurfaceApp } from '@/surface/library-surface.js';
import { controlCalls, fakeSurfaceClient } from '../../support/fake-surface-client.js';

afterEach(() => {
  cleanup();
});

/** 当前选中的是 `main`，而这一行来自 `other`——「部分行没反应」正是这一档。 */
const ELSEWHERE: readonly LibraryRow[] = [
  {
    id: 'far',
    name: '别处的报告.md',
    kind: 'document',
    status: 'available',
    bytes: 128,
    createdAt: 7,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'other',
  },
];

describe('我的文件：行上每一条问路都带着出处', () => {
  it('点「打开位置」交出的是这一行的工作区，不只是它的标识', async () => {
    const asked: Array<readonly [string, string | undefined]> = [];
    render(
      <LibraryPane
        items={ELSEWHERE}
        onReveal={(id, workspaceId) => {
          asked.push([id, workspaceId]);
          return Promise.resolve();
        }}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-reveal="far"]') as Element);

    await waitFor(() => {
      expect(asked).toEqual([['far', 'other']]);
    });
  });

  it('点一行取内容时同样交出这一行的工作区', async () => {
    const asked: Array<readonly [string, string | undefined]> = [];
    render(
      <LibraryPane
        items={ELSEWHERE}
        onRetrieve={(id, workspaceId) => {
          asked.push([id, workspaceId]);
          return Promise.resolve(undefined);
        }}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-id="far"]') as Element);

    await waitFor(() => {
      expect(asked).toEqual([['far', 'other']]);
    });
  });

  /*
   * **问解释是第三条路径，不是前两条的附属。** 已清理的那一行根本不去取内容
   *（取不回来的东西不该发起取回），它直接去问一句"这份产物怎么了"——那一问同样按
   * `workspaceId` 取工作区。前两条修好并不能让这一条跟着好。
   */
  it('已清理的那一行去问解释时，出处同样跟着走', async () => {
    const asked: Array<readonly [string, string | undefined]> = [];
    render(
      <LibraryPane
        items={[{ ...(ELSEWHERE[0] as LibraryRow), status: 'cleaned' }]}
        onExplain={(id, workspaceId) => {
          asked.push([id, workspaceId]);
          return Promise.resolve(undefined);
        }}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-id="far"]') as Element);

    await waitFor(() => {
      expect(asked).toEqual([['far', 'other']]);
    });
  });
});

describe('接线：隔离界面把出处一路送到 owner', () => {
  const client = () =>
    fakeSurfaceClient({
      // 选中的是 `main`，而唯一那份产物在 `other` 里。
      'workspace.list': {
        currentWorkspaceId: 'main',
        workspaces: [
          { id: 'main', name: 'main' },
          { id: 'other', name: 'other' },
        ],
      },
      'library.search-all': ELSEWHERE,
    });

  it('别的工作区那一行，library.reveal 带的是它自己的出处', async () => {
    const host = client();
    render(<LibrarySurfaceApp client={host} scheme="light" />);

    await waitFor(() => {
      expect(document.querySelector('[data-library-reveal="far"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-library-reveal="far"]') as Element);

    await waitFor(() => {
      expect(controlCalls(host, 'library.reveal')).toEqual([{ id: 'far', workspaceId: 'other' }]);
    });
  });

  it('别的工作区那一行，library.retrieve 带的也是它自己的出处', async () => {
    const host = client();
    render(<LibrarySurfaceApp client={host} scheme="light" />);

    await waitFor(() => {
      expect(document.querySelector('[data-library-id="far"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-library-id="far"]') as Element);

    await waitFor(() => {
      expect(controlCalls(host, 'library.retrieve')).toEqual([
        { id: 'far', workspaceId: 'other', offset: 0, length: 3145728 },
      ]);
    });
  });
});
