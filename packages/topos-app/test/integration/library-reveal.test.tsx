/**
 * 资料库两件事：**重复行不许摆两遍**，以及**能在文件管理器里找到它**。
 *
 * 产物是内容快照，用户却把它当成"我那份文件"。他要的下一步动作是打开所在位置——
 * 此前界面上没有任何入口，只能自己去 `~/.topos` 里翻哈希命名的 blob。
 *
 * 判据都是结构：折叠看行数，入口看结构标志与它调没调宿主。不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(() => {
  cleanup();
});

const DUPLICATED: readonly LibraryRow[] = [
  {
    id: 'a',
    name: '华为公司整体概览调研报告',
    kind: 'other',
    status: 'available',
    bytes: 9350,
    createdAt: 1,
    mediaType: 'application/octet-stream',
    sessionId: 's1',
    workspaceId: '测试',
    digest: '777853',
  },
  {
    id: 'b',
    name: '华为公司整体概览调研报告.md',
    kind: 'document',
    status: 'available',
    bytes: 9350,
    createdAt: 2,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: '测试',
    digest: '777853',
  },
];

describe('资料库', () => {
  it('同一份字节只摆一行', () => {
    render(<LibraryPane items={DUPLICATED} />);

    expect(document.querySelectorAll('[data-library-id]')).toHaveLength(1);
    expect(document.querySelector('[data-library-id="b"]')).not.toBeNull();
  });

  it('每行有「在文件夹中显示」的入口，点它问宿主', async () => {
    const asked: string[] = [];
    render(
      <LibraryPane
        items={DUPLICATED}
        onReveal={(id) => {
          asked.push(id);
          return Promise.resolve();
        }}
      />,
    );

    const button = document.querySelector('[data-library-reveal="b"]');
    expect(button).not.toBeNull();
    fireEvent.click(button as Element);

    await waitFor(() => {
      expect(asked).toEqual(['b']);
    });
  });

  it('点它不连带把预览也打开——那是两件事', async () => {
    const opened: string[] = [];
    render(
      <LibraryPane
        items={DUPLICATED}
        onReveal={() => Promise.resolve()}
        onRetrieve={(id) => {
          opened.push(id);
          return Promise.resolve(undefined);
        }}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-reveal="b"]') as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-library-reveal="b"]')).not.toBeNull();
    });
    expect(opened).toEqual([]);
  });

  it('宿主没给这条能力时不摆按钮——摆了就是邀请一次不会发生的交互', () => {
    render(<LibraryPane items={DUPLICATED} />);

    expect(document.querySelector('[data-library-reveal]')).toBeNull();
  });
});

describe('接线：App 把揭示能力接到宿主上', () => {
  it('点入口发出的是 library.reveal，且带着这一件的标识', async () => {
    const { App } = await import('@/app/App.js');
    const { initialState } = await import('@/app/composition/app-state.js');
    const { createFakeHost } = await import('../fake-host.js');

    const host = createFakeHost();
    const original = host.call.bind(host);
    // 一个工作区都没有时，启动路径压根不去装载工作区内容——那样测的就不是接线。
    const answers: Record<string, unknown> = {
      'workspace.list': [{ id: 'main', name: 'main' }],
      'library.search-all': DUPLICATED,
    };
    host.call = async (method, params) => {
      const reply = await original(method, params);
      const answerMethod =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      return answerMethod in answers ? answers[answerMethod] : reply;
    };

    render(<App bridge={host} initial={{ ...initialState(), route: 'library' }} />);

    await waitFor(() => {
      expect(document.querySelector('[data-library-reveal="b"]')).not.toBeNull();
    });
    fireEvent.click(document.querySelector('[data-library-reveal="b"]') as Element);

    await waitFor(() => {
      expect(
        host.calls.some(
          (entry) => entry.method === 'plugin.call' && entry.params?.method === 'library.reveal',
        ),
      ).toBe(true);
    });
    expect(
      host.calls.find(
        (entry) => entry.method === 'plugin.call' && entry.params?.method === 'library.reveal',
      )?.params?.params,
    ).toEqual({ id: 'b', workspaceId: '测试' });
  });
});
