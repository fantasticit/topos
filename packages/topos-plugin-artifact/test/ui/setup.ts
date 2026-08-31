function installDomStubs(): void {
  const computedStyle = window.getComputedStyle;
  window.getComputedStyle = (element) => computedStyle(element);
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
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }

  Object.defineProperty(window, 'ResizeObserver', { writable: true, value: ResizeObserverStub });

  const layoutBox = {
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
  } as DOMRect;

  Element.prototype.getBoundingClientRect = () => layoutBox;
  window.scrollBy = () => undefined;
  window.scrollTo = () => undefined;
}

if (typeof window !== 'undefined' && typeof Element !== 'undefined') {
  installDomStubs();
}
