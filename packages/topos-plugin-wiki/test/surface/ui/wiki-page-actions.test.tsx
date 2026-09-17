// @vitest-environment jsdom
/**
 * **这一页上那两枚按钮：复制正文、下载成文件。**
 *
 * 它们都不经宿主——正文已经在内存里（`snapshot.pages` 带着它），再走一趟 RPC 只是把
 * 同一份字节搬两遍。不经宿主的代价是**没有回执**：宿主那一侧的用例看不见这两条路，
 * 而它们一条走的是 `navigator.clipboard`、一条走 `URL.createObjectURL` + 一次点击，
 * 两个都是浏览器 API，坏了不会有任何一处报错。
 *
 * 所以这一份守三件事：**按下去真的把正文交出去了**（不是空串、不是路径）、
 * **Blob URL 配对回收**（漏一次就漏一整页正文在内存里，而这一页可以很长），
 * 以及**剪贴板不在时不炸**（非安全上下文的 webview 里 `navigator.clipboard` 整个不在，
 * 而它旁边就是下载按钮——同一件事的另一条路）。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildWikiSnapshot } from '@topos/plugin-wiki/browser';
import { WikiPane } from '@/surface/ui/WikiPane.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const TEXT = '# Alpha\n这一页的正文';

const snapshot = buildWikiSnapshot([
  { path: 'gen/index.md', text: '# 目录\n[[alpha]]' },
  { path: 'gen/alpha.md', text: TEXT },
]);

/** 渲染并切到 alpha 那一页——这两枚按钮跟着当前选中走，不是永远拿第一页。 */
function setup() {
  const view = render(
    <WikiPane
      workspaceId="one"
      workspaces={[{ id: 'one', name: 'One' }]}
      onWorkspace={vi.fn()}
      onCompose={vi.fn()}
      port={{ snapshot, loading: false, error: undefined, refresh: vi.fn() }}
    />,
  );
  fireEvent.click(view.container.querySelector('[data-wiki-page="gen/alpha.md"]') as Element);
  return view;
}

describe('复制这一页', () => {
  it('把当前这一页的正文交给剪贴板', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { container } = setup();

    fireEvent.click(container.querySelector('[data-wiki-copy]') as Element);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    /* 交出去的是正文，不是路径、不是空串——这两种都曾经是"看上去成功了"的失败态。 */
    expect(String(writeText.mock.lastCall)).toContain('这一页的正文');
  });

  /**
   * **剪贴板不在时吞掉，不炸也不谎报。** 非安全上下文的 webview 里
   * `navigator.clipboard` 整个是 `undefined`；这一处旁边就是下载按钮，
   * 而一枚图标按钮上摆不下一句解释。
   */
  it('剪贴板整个不在时不抛错，也不留下没人接的 rejection', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    /*
     * **`not.toThrow()` 对这条路没有意义**：点击处理器把那个 async 调用 `void` 掉了，
     * async 函数永远不会同步抛，于是无论实现对不对这句都成立。实测：把
     * `copyToClipboard` 里的 `?.` 与 `.catch` 一起去掉，这一条照样绿——真正让整轮
     * 退出码变 1 的是 vitest 对未处理 rejection 的策略，不是这句断言。
     *
     * 改成守「有没有 rejection 逃出去」。它要在微任务之后的一轮才上报到 process 上，
     * 所以这里让出一个宏任务——是刻意制造交错，不是睡固定时长。
     */
    const escaped: unknown[] = [];
    const watch = (reason: unknown) => escaped.push(reason);
    process.on('unhandledRejection', watch);
    try {
      const { container } = setup();

      fireEvent.click(container.querySelector('[data-wiki-copy]') as Element);
      await new Promise((resolve) => {
        setImmediate(resolve);
      });

      expect(escaped).toEqual([]);
    } finally {
      process.off('unhandledRejection', watch);
    }
  });

  it('剪贴板写失败（没授权）时也吞掉', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('拒绝访问剪贴板');
    });
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { container } = setup();

    fireEvent.click(container.querySelector('[data-wiki-copy]') as Element);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
  });
});

describe('下载这一页', () => {
  it('存成一个以文件名命名的 Blob，并把它回收掉', () => {
    const created: Blob[] = [];
    const revoked: string[] = [];
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: (blob: Blob) => {
        created.push(blob);
        return 'blob:wiki-under-test';
      },
      revokeObjectURL: (url: string) => revoked.push(url),
    });
    const clicks: string[] = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const node = realCreate(tag) as HTMLElement;
      if (tag === 'a') {
        node.click = () => clicks.push((node as HTMLAnchorElement).download);
      }
      return node;
    });
    const { container } = setup();

    fireEvent.click(container.querySelector('[data-wiki-download]') as Element);

    /* 文件名取路径的最后一段，不是整条路径——`gen/alpha.md` 存下来该叫 `alpha.md`。 */
    expect(clicks).toStrictEqual(['alpha.md']);
    expect(created).toHaveLength(1);
    /*
     * **回收必须配对。** 漏一次就漏一整页正文在内存里，而这一页可以很长；
     * 而且漏了之后屏幕上一切正常，没有任何一处会报。
     */
    expect(revoked).toStrictEqual(['blob:wiki-under-test']);
  });
});
