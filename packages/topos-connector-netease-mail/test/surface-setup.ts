import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';
afterEach(cleanup);
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, 'ResizeObserver', { writable: true, value: Observer });
  const computed = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((element: Element) =>
    computed(element)) as typeof window.getComputedStyle;
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
}
