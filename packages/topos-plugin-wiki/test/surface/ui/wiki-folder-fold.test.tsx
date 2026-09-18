// @vitest-environment jsdom
/**
 * **列表按目录分组，每组折得起来。**
 *
 * 知识库会长到几百页，而它们天然按目录分堆（`gen/` 是模型整理出来的，`raw/` 是收进来
 * 的原件）。折叠是这一屏唯一的"把一堆收起来"的手段。
 *
 * 三件事：**折起来之后那一组的页面真的不在 DOM 里**（只是 `display: none` 的话，
 * 搜索与计数仍然会把它们算进去）、**展开状态在 `aria-expanded` 上说得出来**
 * （读屏要听得见这一下折的是什么）、以及**根目录那一层不画折叠头**——它没有名字，
 * 画出来就是一行空的分组。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@/surface/ui/WikiPane.js';

afterEach(cleanup);

const snapshot = buildWikiSnapshot([
  { path: 'top.md', text: '# 根目录那一页' },
  { path: 'gen/index.md', text: '# 目录' },
  { path: 'gen/alpha.md', text: '# Alpha' },
  { path: 'raw/source.md', text: '# 原件' },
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

describe('目录分组的折叠', () => {
  it('点一下折起来：那一组的页面从 DOM 里消失，其余组不受影响', () => {
    const { container } = setup();
    const gen = container.querySelector('[data-wiki-folder="gen"]') as HTMLElement;

    expect(container.querySelector('[data-wiki-page="gen/alpha.md"]')).not.toBeNull();
    expect(gen.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(gen);

    /* **真的不在 DOM 里**，不是藏起来——藏起来的话搜索与计数仍会把它们算进去。 */
    expect(container.querySelector('[data-wiki-page="gen/alpha.md"]')).toBeNull();
    expect(gen.getAttribute('aria-expanded')).toBe('false');
    /* 折的是这一组，不是整张列表。 */
    expect(container.querySelector('[data-wiki-page="raw/source.md"]')).not.toBeNull();
  });

  it('再点一下展开回来', () => {
    const { container } = setup();
    const gen = container.querySelector('[data-wiki-folder="gen"]') as HTMLElement;

    fireEvent.click(gen);
    fireEvent.click(gen);

    expect(container.querySelector('[data-wiki-page="gen/alpha.md"]')).not.toBeNull();
    expect(gen.getAttribute('aria-expanded')).toBe('true');
  });

  it('两组各折各的，互不牵连', () => {
    const { container } = setup();

    fireEvent.click(container.querySelector('[data-wiki-folder="gen"]') as Element);
    fireEvent.click(container.querySelector('[data-wiki-folder="raw"]') as Element);

    expect(container.querySelector('[data-wiki-page="gen/alpha.md"]')).toBeNull();
    expect(container.querySelector('[data-wiki-page="raw/source.md"]')).toBeNull();

    fireEvent.click(container.querySelector('[data-wiki-folder="gen"]') as Element);

    expect(container.querySelector('[data-wiki-page="gen/alpha.md"]')).not.toBeNull();
    /* 展开 gen 不该把 raw 也一起带开——状态是每组一份，不是一个全局开关。 */
    expect(container.querySelector('[data-wiki-page="raw/source.md"]')).toBeNull();
  });

  /** 根目录那一层没有名字，不该画出一行空的折叠头。 */
  it('根目录那一层不画折叠头，但页面照常在', () => {
    const { container } = setup();

    expect(container.querySelector('[data-wiki-folder=""]')).toBeNull();
    expect(container.querySelector('[data-wiki-page="top.md"]')).not.toBeNull();
  });
});
