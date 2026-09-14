import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { HtmlPreview, intrinsicDocumentWidth } from '@/features/library/ui/HtmlPreview.js';

const REAL_RESIZE_OBSERVER = globalThis.ResizeObserver;

afterEach(() => {
  globalThis.ResizeObserver = REAL_RESIZE_OBSERVER;
});

function recordingResizeObserver(): { fire: () => void } {
  let notify: () => void = () => undefined;
  class Observer {
    constructor(callback: ResizeObserverCallback) {
      notify = () => callback([], this as unknown as ResizeObserver);
    }
    observe(): void {}
    disconnect(): void {}
  }
  globalThis.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  return { fire: () => notify() };
}

it('HTML适宽测量包含根节点没有报告出来的嵌套固定画布', () => {
  const document = new DOMParser().parseFromString(
    '<body><main class="wrap"><figure class="slide"></figure></main></body>',
    'text/html',
  );
  const slide = document.querySelector<HTMLElement>('.slide')!;
  for (const element of [document.documentElement, document.body]) {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 620 });
  }
  Object.defineProperty(slide, 'offsetWidth', { configurable: true, value: 1280 });
  Object.defineProperty(slide, 'scrollWidth', { configurable: true, value: 1280 });

  expect(intrinsicDocumentWidth(document)).toBe(1280);
});

it('HTML预览为带固有宽高的canvas注入预览尺寸，并保留适应宽度控件', () => {
  render(
    <HtmlPreview
      content={'<html><head></head><body><canvas width="480" height="480"></canvas></body></html>'}
    />,
  );
  const frame = screen.getByTitle('HTML 预览');
  expect(frame.getAttribute('srcdoc')).toContain('width:480px;height:480px');
  expect(frame.getAttribute('srcdoc')).toContain('width:max-content');
  expect(frame.getAttribute('srcdoc')).not.toContain('overflow-x:hidden');
  expect(screen.getByRole('radio', { name: '适应宽度' })).toBeDefined();
});

it('HTML适宽后只有容器高度变化时继续保留固有宽度与缩放比例', () => {
  const observer = recordingResizeObserver();
  const { container } = render(
    <HtmlPreview content="<html><body><article>report</article></body></html>" />,
  );
  const frame = container.querySelector<HTMLIFrameElement>('iframe[title="HTML 预览"]')!;
  const viewport = frame.parentElement!.parentElement!;
  Object.defineProperties(viewport, {
    clientWidth: { configurable: true, value: 600 },
    clientHeight: { configurable: true, value: 300 },
  });
  act(observer.fire);

  const document = frame.contentDocument!;
  document.body.innerHTML = '<article>report</article>';
  const article = document.querySelector<HTMLElement>('article')!;
  for (const element of [document.documentElement, document.body]) {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 600 });
  }
  Object.defineProperties(article, {
    offsetWidth: { configurable: true, value: 1200 },
    scrollWidth: { configurable: true, value: 1200 },
  });
  fireEvent.load(frame);
  expect(frame.style.width).toBe('1200px');
  expect(frame.style.transform).toBe('scale(0.5)');

  Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 400 });
  act(observer.fire);

  expect(frame.style.width).toBe('1200px');
  expect(frame.style.transform).toBe('scale(0.5)');
});

it('HTML适宽测量遇到没有盒模型读数的元素时照常给出固定画布宽度', () => {
  /*
   * `<svg>`、`<math>` 及其后代不是 `HTMLElement`：`offsetLeft` 与 `offsetParent` 都是
   * `undefined`。逐元素上溯若只判「不为空」，就会拿 `undefined` 当元素再走一跳，抛
   * `TypeError` 把整次测量连同适应宽度一起废掉——模型产出的 HTML 报告里图示几乎都是 SVG。
   */
  const document = new DOMParser().parseFromString(
    '<body><figure class="slide"></figure><svg viewBox="0 0 96 96"><circle cx="48" cy="48" r="40"></circle></svg></body>',
    'text/html',
  );
  const slide = document.querySelector<HTMLElement>('.slide')!;
  for (const element of [document.documentElement, document.body]) {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 620 });
  }
  Object.defineProperty(slide, 'offsetWidth', { configurable: true, value: 1280 });
  Object.defineProperty(slide, 'scrollWidth', { configurable: true, value: 1280 });

  expect(intrinsicDocumentWidth(document)).toBe(1280);
});

it('HTML适宽测量在 foreignObject 那一跳上不产出 NaN', () => {
  /*
   * `<foreignObject>` 里的 HTML 元素自己有 `offsetLeft`，而它的 `offsetParent` 是那个
   * `foreignObject`——一个 `SVGElement`。判据若只用在起点、上溯时放宽成「既不是 null
   * 也不是 undefined」，就会往上多走一跳拿到 `undefined`，`left += undefined` 得到
   * `NaN`，一路淌进 `scale` 变成被浏览器丢弃的样式声明：不抛错，但同样不缩放。
   */
  const document = new DOMParser().parseFromString(
    '<body><figure class="slide"></figure><svg><foreignObject><div class="label"></div></foreignObject></svg></body>',
    'text/html',
  );
  const slide = document.querySelector<HTMLElement>('.slide')!;
  const label = document.querySelector<HTMLElement>('.label')!;
  for (const element of [document.documentElement, document.body]) {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 620 });
  }
  Object.defineProperty(slide, 'offsetWidth', { configurable: true, value: 1280 });
  Object.defineProperty(slide, 'scrollWidth', { configurable: true, value: 1280 });
  for (const [name, value] of [
    ['offsetLeft', 0],
    ['offsetWidth', 96],
    ['offsetParent', document.querySelector('foreignObject')],
  ] as const) {
    Object.defineProperty(label, name, { configurable: true, value });
  }

  expect(intrinsicDocumentWidth(document)).toBe(1280);
});
