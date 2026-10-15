import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useInspectorOverlayFocus } from '@/app/composition/use-inspector-overlay-focus.js';

/**
 * 只搭钩子要找的三样东西：侧边栏开关、覆盖层里选中的标签、覆盖层之外的另一处可聚焦元素。
 * 几何与 `inert` 的真实效果归浏览器用例（`chrome-alignment.browser.test.ts`），这里只管
 * 「什么时候挪焦点、挪到哪」这条状态转换。
 */
function mountChrome(): { toggle: HTMLElement; tab: HTMLElement; elsewhere: HTMLElement } {
  document.body.innerHTML = `
    <button data-inspector-toggle="true">toggle</button>
    <button data-elsewhere="true">elsewhere</button>
    <div data-preview-column="true"><button role="tab" aria-selected="true">tab</button></div>
  `;
  const pick = (selector: string) => document.querySelector<HTMLElement>(selector) as HTMLElement;
  return {
    toggle: pick('[data-inspector-toggle]'),
    tab: pick('[role="tab"]'),
    elsewhere: pick('[data-elsewhere]'),
  };
}

function removePreviewColumn(): void {
  document.querySelector('[data-preview-column]')?.remove();
}

interface Props {
  readonly visible: boolean;
  readonly compact: boolean;
}

function renderOverlay(initialProps: Props) {
  return renderHook(({ visible, compact }: Props) => useInspectorOverlayFocus(visible, compact), {
    initialProps,
  });
}

describe('窄屏覆盖层的判据与焦点进出', () => {
  let chrome: ReturnType<typeof mountChrome>;
  beforeEach(() => {
    chrome = mountChrome();
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('只有「打开且窄屏」才判为覆盖：工作区标记与对话列 inert 同出一处', () => {
    const view = renderOverlay({ visible: true, compact: false });
    expect(view.result.current.workArea['data-inspector-overlay']).toBe('false');
    expect(view.result.current.column.inert).toBeUndefined();

    view.rerender({ visible: false, compact: true });
    expect(view.result.current.workArea['data-inspector-overlay']).toBe('false');
    expect(view.result.current.column.inert).toBeUndefined();

    view.rerender({ visible: true, compact: true });
    expect(view.result.current.workArea['data-inspector-overlay']).toBe('true');
    expect(view.result.current.column.inert).toBe(true);
  });

  it('进入覆盖时焦点交给选中的标签；覆盖层卸掉后焦点还给开关', () => {
    chrome.toggle.focus();
    const view = renderOverlay({ visible: false, compact: true });
    view.rerender({ visible: true, compact: true });
    expect(document.activeElement).toBe(chrome.tab);

    removePreviewColumn();
    view.rerender({ visible: false, compact: true });
    expect(document.activeElement).toBe(chrome.toggle);
  });

  it('放宽到两列时焦点仍在侧边栏里，也还给开关', () => {
    const view = renderOverlay({ visible: true, compact: true });
    expect(document.activeElement).toBe(chrome.tab);
    view.rerender({ visible: true, compact: false });
    expect(document.activeElement).toBe(chrome.toggle);
  });

  it('焦点已被用户带去别处时不抢回开关', () => {
    const view = renderOverlay({ visible: true, compact: true });
    chrome.elsewhere.focus();
    removePreviewColumn();
    view.rerender({ visible: false, compact: true });
    expect(document.activeElement).toBe(chrome.elsewhere);
  });

  it('从未覆盖过时不动焦点：宽屏开合与初次渲染都不挪', () => {
    chrome.elsewhere.focus();
    const view = renderOverlay({ visible: false, compact: false });
    view.rerender({ visible: true, compact: false });
    view.rerender({ visible: false, compact: false });
    expect(document.activeElement).toBe(chrome.elsewhere);
  });
});
