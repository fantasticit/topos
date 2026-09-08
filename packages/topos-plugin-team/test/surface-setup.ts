import { configure } from '@testing-library/react';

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
}
