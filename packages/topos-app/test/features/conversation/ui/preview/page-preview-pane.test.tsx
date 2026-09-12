/**
 * 预览区里那一格网页（`topos-preview-open-url` spec 场景 5/6/6b/8）。
 *
 * **判据全部落在行为与结构上**：`iframe` 取的是哪个地址、`sandbox` 给了哪几项、
 * 状态在哪一档。不断言文案与颜色（`topos/no-presentation-assertion`）。
 */
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PagePreviewPane } from '@/features/conversation/ui/preview/PagePreviewPane.js';

const URL_A = 'http://127.0.0.1:56417/?doc=demo';
const URL_B = 'http://localhost:3000/editor';

/**
 * **每条用例自己收摊，查询一律限定在自己那棵树里。**
 *
 * 不收的话 `document.querySelector` 取到的是**上一条用例留下的那一格**——第一版就栽在
 * 这里：超时那条读到的是前一条已经 `load` 过的面板，于是它从一开始就是"已加载"。
 */
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function frameOf(root: HTMLElement): HTMLIFrameElement {
  const frame = root.querySelector('iframe');
  if (frame === null) {
    throw new Error('这一格里没有 iframe');
  }
  return frame;
}

/** jsdom 的 `HTMLIFrameElement` 没有 `sandbox` 这个 DOMTokenList，只能读属性。 */
function sandboxOf(root: HTMLElement): readonly string[] {
  return (frameOf(root).getAttribute('sandbox') ?? '')
    .split(/\s+/u)
    .filter((token) => token !== '');
}

function paneState(root: HTMLElement): string | null {
  return root.querySelector('[data-page-preview]')?.getAttribute('data-page-state') ?? null;
}

describe('网页预览这一格', () => {
  it('把地址交给 iframe，并且只给约定的那几项权限', () => {
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />,
    );

    expect(frameOf(container).getAttribute('src')).toBe(URL_A);
    expect([...sandboxOf(container)].sort()).toEqual([
      'allow-forms',
      'allow-same-origin',
      'allow-scripts',
    ]);
  });

  /**
   * **不许的三样**：顶层跳转、开新窗口、下载。它们都会把内容甩出这一格，
   * 而这一格存在的理由就是别把用户甩出去（design D6）。
   */
  it('不给顶层跳转、开新窗口与下载', () => {
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />,
    );

    expect(
      sandboxOf(container).filter((token) =>
        ['allow-top-navigation', 'allow-popups', 'allow-downloads'].includes(token),
      ),
    ).toEqual([]);
  });

  it('加载完盖住加载态', () => {
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />,
    );

    expect(paneState(container)).toBe('loading');
    fireEvent.load(frameOf(container));

    expect(paneState(container)).toBe('ready');
  });

  /**
   * **超时才算没加载出来。** 跨源 `iframe` 的 `onerror` 多数情况不触发，本端只能靠等。
   * 用假时钟推，不睡墙钟（`rules/coding-standards.md`：固定 sleep 不算等待）。
   */
  it('等过约定的时间还没加载出来就落到失败那一档', () => {
    vi.useFakeTimers();
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} timeoutMs={5000} onClose={() => undefined} />,
    );

    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(paneState(container)).toBe('loading');

    act(() => {
      vi.advanceTimersByTime(2);
    });
    expect(paneState(container)).toBe('failed');
  });

  it('超时之后才加载出来，仍然认它', () => {
    vi.useFakeTimers();
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} timeoutMs={5000} onClose={() => undefined} />,
    );
    act(() => {
      vi.advanceTimersByTime(5001);
    });
    expect(paneState(container)).toBe('failed');

    fireEvent.load(frameOf(container));

    expect(paneState(container)).toBe('ready');
  });

  it('点重新加载会真的再取一次，并回到加载态', () => {
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />,
    );
    fireEvent.load(frameOf(container));
    const before = frameOf(container);

    fireEvent.click(within(container).getByLabelText('重新加载网页'));

    // key 变了即这是一个新挂上去的 iframe——只改 src 的话浏览器可能原样留着上一次的文档。
    expect(frameOf(container)).not.toBe(before);
    expect(paneState(container)).toBe('loading');
  });

  /**
   * **同一个地址被打开两次是常事**（技能重跑一遍），而用户可能在中间把这一格关掉了。
   * 按地址去重的话它再也不会回来，所以判据是"第几次打开"。
   */
  it('同一个地址再打开一次也重新取', () => {
    const view = render(<PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />);
    fireEvent.load(frameOf(view.container));
    const before = frameOf(view.container);

    view.rerender(<PagePreviewPane url={URL_A} opened={2} onClose={() => undefined} />);

    expect(frameOf(view.container)).not.toBe(before);
    expect(paneState(view.container)).toBe('loading');
  });

  it('换了地址就换一页', () => {
    const view = render(<PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />);
    view.rerender(<PagePreviewPane url={URL_B} opened={1} onClose={() => undefined} />);

    expect(frameOf(view.container).getAttribute('src')).toBe(URL_B);
  });

  it('三个动作都在，且各有无障碍名称', () => {
    const opened: string[] = [];
    const closed: number[] = [];
    const { container } = render(
      <PagePreviewPane
        url={URL_A}
        opened={1}
        onClose={() => closed.push(1)}
        onOpenExternally={(url) => opened.push(url)}
      />,
    );

    fireEvent.click(within(container).getByLabelText('在系统浏览器中打开'));
    fireEvent.click(within(container).getByLabelText('关闭网页预览'));

    expect([opened, closed]).toEqual([[URL_A], [1]]);
    expect(within(container).getByLabelText('重新加载网页')).toBeTruthy();
  });

  /** **拿不到那一格就不摆那个按钮**：摆一个点了没反应的按钮比不摆更糟（§5.4）。 */
  it('没有在系统浏览器打开这条能力时不摆那个按钮', () => {
    const { container } = render(
      <PagePreviewPane url={URL_A} opened={1} onClose={() => undefined} />,
    );

    expect(within(container).queryByLabelText('在系统浏览器中打开')).toBeNull();
  });
});
