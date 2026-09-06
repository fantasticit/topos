/**
 * **资料库上千行时不许把它们一次画进 DOM。**
 *
 * 实测原话：「out 文件超过几千个，页面非常卡顿」。三层各量了一遍（3000 行）：
 *
 * | 层 | 代价 |
 * | --- | --- |
 * | 宿主对账（`existsSync` 逐行） | 7.8 毫秒 |
 * | 传输（载荷 533 KB，`JSON.parse`） | 1.6 毫秒 |
 * | **渲染**（表格把 3000 行全画出来，21075 个 DOM 节点） | **1500 毫秒**；此后每在筛选框敲一个字符再花 420 毫秒 |
 *
 * 渲染比另外两层大两个数量级，因此闸只该设在**画出去多少行**这一层——先动另外两层
 * 等于没动。判据也因此落在行数上，而不是"快了多少毫秒"：毫秒随机器变，
 * 「画出去的行数与总数无关」不随机器变。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LIBRARY_PAGE_SIZE, LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

afterEach(() => {
  cleanup();
});

function rowsOf(count: number): readonly LibraryRow[] {
  return Array.from({ length: count }, (_value, index) => ({
    id: `a${index}`,
    name: `report-${index}.md`,
    kind: 'document',
    status: 'available',
    bytes: 1024 + index,
    createdAt: 1_700_000_000_000 + index,
    mediaType: 'text/markdown',
    sessionId: 's1',
    digest: `d${index}`,
  }));
}

function renderedIds(): string[] {
  return [...document.querySelectorAll('[data-library-id]')].map(
    (node) => node.getAttribute('data-library-id') ?? '',
  );
}

describe('几千行也只画一页', () => {
  it('三千行进来，画出去的行数与总数无关', () => {
    render(<LibraryPane items={rowsOf(3000)} />);

    expect(renderedIds()).toHaveLength(LIBRARY_PAGE_SIZE);
    /*
     * 上一条拿常数比常数，把闸开到五百它照样绿。这一条钉的是**上界本身得小**：
     * 一次画多少行是这一页的性能闸，闸口开多大不能是一个可以随手调的自由参数。
     */
    expect(LIBRARY_PAGE_SIZE).toBeLessThanOrEqual(100);
  });

  it('一百行与三千行画出来一样多——上界是常数，不是总数的一个比例', () => {
    const { unmount } = render(<LibraryPane items={rowsOf(100)} />);
    const small = renderedIds().length;
    unmount();
    render(<LibraryPane items={rowsOf(3000)} />);

    expect(small).toBe(renderedIds().length);
  });

  /**
   * **翻得到后面的行**，否则这就不是分页而是丢数据：几千件产物里，用户要的那件
   * 多半不在最前面五十条。
   */
  it('翻到第二页拿到的是接下去那一批，不是同一批', () => {
    render(<LibraryPane items={rowsOf(3000)} />);
    const first = renderedIds();

    fireEvent.click(document.querySelector('li[title="2"]') as Element);

    const second = renderedIds();
    expect(second).toHaveLength(LIBRARY_PAGE_SIZE);
    expect(second.some((id) => first.includes(id))).toBe(false);
  });

  /**
   * **筛选是在整份数据上筛，不是在当前这一页上筛。**
   *
   * 分页最容易的退化方式恰恰是这个：先切一页再筛，于是用户搜一个真实存在的名字
   * 却什么都搜不到——而那正是他有几千件产物时唯一用得上的功能。
   */
  it('搜一个只出现在很后面的名字也搜得到', () => {
    render(<LibraryPane items={rowsOf(3000)} />);

    fireEvent.change(document.querySelector('input[data-library-search="true"]') as Element, {
      target: { value: 'report-2999.md' },
    });

    expect(renderedIds()).toEqual(['a2999']);
  });

  /**
   * **筛完不许停在一页空的上。**
   *
   * 翻到后面几页再筛掉大部分行，当前页就超出了范围；此时画零行，而用户看到的是
   * 「搜什么都没有」——一个比卡顿更难自查的故障。
   *
   * **如实说**：今天满足它的是表格自己（数据变短时它把越界的页码收回来），本组件
   * 一行代码都没为此写——原本写过一句夹紧，变异检验证明删掉它这条照样绿，于是删了。
   * 这条用例仍然留着，因为它守的是**用户看到什么**：哪天换成自己切片的实现，
   * 忘了这件事就会在这里红。
   */
  it('翻到后面再筛窄，退回还有内容的那一页而不是一页空的', () => {
    render(<LibraryPane items={rowsOf(3000)} />);
    fireEvent.click(document.querySelector('li[title="5"]') as Element);

    fireEvent.change(document.querySelector('input[data-library-search="true"]') as Element, {
      target: { value: 'report-1.md' },
    });

    expect(renderedIds()).toEqual(['a1']);
  });
});
