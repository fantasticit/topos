import { configure } from '@testing-library/react';
import { createElement } from 'react';
import { vi } from 'vitest';

// jsdom 没有 Web Worker；真实 Monaco 与 worker 的装配由 App 那一侧的浏览器用例验证。
vi.mock('@topos/ui/shared/file-preview/ui/MonacoCodePreview.js', () => ({
  default: ({ text }: { text: string }) =>
    createElement('pre', { 'data-monaco-preview': 'test' }, text),
}));
if (typeof window !== 'undefined') {
  configure({ asyncUtilTimeout: 5_000 });

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });

  class ResizeObserverStub {
    observe(): void {
      return undefined;
    }
    unobserve(): void {
      return undefined;
    }
    disconnect(): void {
      return undefined;
    }
  }

  Object.defineProperty(window, 'ResizeObserver', {
    writable: true,
    value: ResizeObserverStub,
  });

  const computed = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((element: Element, pseudoElt?: string | null) => {
    if (pseudoElt) {
      return {
        overflow: 'scroll',
        overflowX: 'hidden',
        overflowY: 'scroll',
        width: '0px',
        getPropertyValue: () => '',
      } as unknown as CSSStyleDeclaration;
    }
    return computed(element);
  }) as typeof window.getComputedStyle;

  const layoutBox: DOMRect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 800,
    bottom: 24,
    width: 800,
    height: 24,
    toJSON() {
      return this;
    },
  };

  const clientRects = (): DOMRectList => {
    const list = [layoutBox] as unknown as DOMRectList;
    Object.assign(list, {
      item: (index: number) => (index === 0 ? layoutBox : null),
      length: 1,
    });
    return list;
  };

  window.scrollBy = () => undefined;
  window.scrollTo = () => undefined;

  document.elementFromPoint = () => document.body;

  Range.prototype.getBoundingClientRect = () => layoutBox;
  Range.prototype.getClientRects = () => clientRects();
  Element.prototype.getBoundingClientRect = () => layoutBox;
  Element.prototype.getClientRects = () => clientRects();
  Object.defineProperty(Text.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: () => layoutBox,
  });
  Object.defineProperty(Text.prototype, 'getClientRects', {
    configurable: true,
    value: () => clientRects(),
  });
}
