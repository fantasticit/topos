/**
 * **资料库这一页要说得出「交付目录里那个文件还在不在」。**
 *
 * 实测原话：「资产页有 bug：内容和 out 对不上，out 删光了，还有内容」。产物是快照，
 * 删掉 `out/` 之后资料库里那份内容确实还取得回——这是设计，不是缺陷。缺陷是这一页
 * 对此**一个字都不说**：用户手上已经没有那个文件了，页面却和什么都没发生时长得一样。
 *
 * 三态必须都表达得出来，且第三态**不是**第二态：
 *  - 还在；
 *  - 已经没了（他自己删的，或者别的进程删的）；
 *  - 说不出来（老宿主不回这个字段、捞回来的残骸没有落点）。
 *
 * 判据落在结构标志上，不断言文案。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(() => {
  cleanup();
});

const ROW: LibraryRow = {
  id: 'a1',
  name: '报告.md',
  kind: 'document',
  status: 'available',
  bytes: 12,
  createdAt: 1,
  mediaType: 'text/markdown',
  sessionId: 's1',
};

function deliveredFlagOf(id: string): string | null {
  return (
    document.querySelector(`[data-library-id="${id}"]`)?.getAttribute('data-library-delivered') ??
    null
  );
}

describe('每一行说得出交付目录里还有没有那个文件', () => {
  it('out 被删光之后那几行标成「盘上没了」，而它们照旧在表里（记录没被删）', () => {
    render(
      <LibraryPane
        items={[
          { ...ROW, delivered: false },
          { ...ROW, id: 'a2', delivered: false },
        ]}
      />,
    );

    expect(document.querySelectorAll('[data-library-id]')).toHaveLength(2);
    expect(deliveredFlagOf('a1')).toBe('gone');
    expect(deliveredFlagOf('a2')).toBe('gone');
  });

  it('文件还在的那几行标成「还在」——否则这个标志恒为一值，等于没标', () => {
    render(<LibraryPane items={[{ ...ROW, delivered: true }]} />);

    expect(deliveredFlagOf('a1')).toBe('present');
  });

  it('宿主没说这一位时不标：老宿主与残骸都属于"答不上来"，不是"没了"', () => {
    render(<LibraryPane items={[ROW]} />);

    expect(deliveredFlagOf('a1')).toBeNull();
  });

  /**
   * **「盘上没了」不许连带把这一行变成点不开的。**
   *
   * 内容是快照，仍然取得回——正是删了本地文件之后还能找回来，资料库才有存在的理由。
   * 把两件事捆在一起，用户删一次 `out/` 就永久失去了那份东西。
   */
  it('盘上没了照样点得开，取回走的仍是原来那条路', async () => {
    const asked: string[] = [];
    render(
      <LibraryPane
        items={[{ ...ROW, delivered: false }]}
        onRetrieve={(id) => {
          asked.push(id);
          return Promise.resolve({ mediaType: 'text/markdown', bytes: '' });
        }}
      />,
    );

    fireEvent.click(document.querySelector('[data-library-id="a1"]') as Element);

    await waitFor(() => {
      expect(asked).toEqual(['a1']);
    });
  });
});

describe('接线：宿主说的那一位一路到行上', () => {
  it('library.search-all 回的 delivered 落在行的结构标志里', async () => {
    const { App } = await import('@/app/App.js');
    const { initialState } = await import('@/app/composition/app-state.js');
    const { createFakeHost } = await import('../fake-host.js');

    const host = createFakeHost();
    const original = host.call.bind(host);
    const answers: Record<string, unknown> = {
      'workspace.list': [{ id: 'main', name: 'main' }],
      'library.search-all': [
        { ...ROW, workspaceId: 'main', delivered: false },
        { ...ROW, id: 'a2', workspaceId: 'main', delivered: true },
      ],
    };
    host.call = async (method, params) => {
      const reply = await original(method, params);
      const answerMethod =
        method === 'plugin.call' && typeof params?.method === 'string' ? params.method : method;
      return answerMethod in answers ? answers[answerMethod] : reply;
    };

    render(<App bridge={host} initial={{ ...initialState(), route: 'library' }} />);

    await waitFor(() => {
      expect(document.querySelector('[data-library-id="a1"]')).not.toBeNull();
    });
    expect(deliveredFlagOf('a1')).toBe('gone');
    expect(deliveredFlagOf('a2')).toBe('present');
  });
});
