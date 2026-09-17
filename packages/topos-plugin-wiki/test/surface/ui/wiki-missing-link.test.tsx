// @vitest-environment jsdom
/**
 * **点了一条指向不存在页面的链接：说出来，不静默。**
 *
 * 知识库的正文由模型写，`[[某页]]` 这种引用**可以指向一个还没被建出来的页面**——
 * 而那正是最该被说出来的一刻：用户点了、什么都没发生，他分不清是"这条链接坏了"
 * 还是"我点歪了"。
 *
 * 这一条守三件事：**点了会说**、**说的是哪一个目标**、**关得掉**（那条提示是一次性的，
 * 关掉之后不该一直挂在屏幕上）。
 *
 * 断的是提示在不在、以及它带的目标标识，不断那句话的措辞
 * （`topos/no-presentation-assertion`）。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@/surface/ui/WikiPane.js';

afterEach(cleanup);

/** 一页里有两条链接：一条指向真实存在的页面，一条指向还没建出来的。 */
const snapshot = buildWikiSnapshot([
  { path: 'gen/index.md', text: '# 目录\n[[alpha]]\n[[还没建出来的一页]]' },
  { path: 'gen/alpha.md', text: '# Alpha' },
]);

function setup() {
  return render(
    <WikiPane
      workspaceId="one"
      workspaces={[{ id: 'one', name: 'One' }]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{ snapshot, loading: false, error: undefined, refresh: vi.fn() }}
    />,
  );
}

/** 正文里那几条内部链接。 */
function linksOf(container: HTMLElement): HTMLAnchorElement[] {
  return [...container.querySelectorAll('article a')] as HTMLAnchorElement[];
}

describe('指向不存在页面的链接', () => {
  it('点下去会出一条提示，提示里带着点的是哪一个目标', async () => {
    const { container } = setup();

    const dead = linksOf(container).find((one) => one.textContent?.includes('还没建出来'));
    expect(dead).toBeDefined();
    fireEvent.click(dead as Element);

    /*
     * 断的是**提示自己带的那个目标标识**，不是整页的文字。
     *
     * 原先写的是 `container.textContent` 含目标名——而那几个字由正文里那条链接
     * 自己提供，链接一直都在，提示说不说得出目标它都成立。实测：把提示里的目标
     * 去掉（写成定长文字），或把上报的目标换成一个固定串，三条用例全绿。
     */
    await waitFor(() => {
      expect(container.querySelector('[data-wiki-missing]')).not.toBeNull();
    });
    expect(container.querySelector('[data-wiki-missing]')?.getAttribute('data-wiki-missing')).toBe(
      '还没建出来的一页',
    );
    expect(container.querySelector('[data-wiki-missing]')?.textContent).toContain(
      '还没建出来的一页',
    );
  });

  it('关掉之后就不再挂着', async () => {
    const { container } = setup();
    const dead = linksOf(container).find((one) => one.textContent?.includes('还没建出来'));
    fireEvent.click(dead as Element);

    await waitFor(() => {
      expect(container.querySelector('.ant-alert')).not.toBeNull();
    });
    const close =
      container.querySelector('.ant-alert button') ??
      container.querySelector('.ant-alert-close-icon');
    fireEvent.click(close as Element);

    await waitFor(() => {
      expect(container.querySelector('.ant-alert')).toBeNull();
    });
  });

  it('指向真实页面的那条不出提示，直接翻过去', async () => {
    const { container } = setup();

    const live = linksOf(container).find((one) => one.textContent?.includes('alpha'));
    fireEvent.click(live as Element);

    await waitFor(() => {
      expect(container.querySelector('[aria-current="page"]')?.getAttribute('data-wiki-page')).toBe(
        'gen/alpha.md',
      );
    });
    expect(container.querySelector('.ant-alert')).toBeNull();
  });
});
