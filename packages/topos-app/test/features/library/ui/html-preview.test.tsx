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
