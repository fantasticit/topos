/** 界面用例的环境补丁：jsdom 缺的几个浏览器接口。node 环境的用例里什么都不做。 */
if (typeof window !== 'undefined') {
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
