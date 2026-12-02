import { useLayoutEffect } from 'react';

/** 只有可见工作台的内容锚点可以缩小弹窗定位区域；整窗视图不继承隐藏侧栏。 */
export function modalViewportOf(doc: Document) {
  const width = doc.defaultView?.innerWidth ?? 0;
  const height = doc.defaultView?.innerHeight ?? 0;
  const anchor = Array.from(
    doc.querySelectorAll<HTMLElement>('[data-modal-anchor="content"]'),
  ).find((one) => !one.closest('[hidden]'));
  const rect = anchor?.getBoundingClientRect();
  const left = rect && rect.width > 0 ? Math.max(0, Math.min(rect.left, width)) : 0;
  return { left, width: width - left, height };
}

/** 全部声明式和命令式弹窗读取同一根变量，不各自判断当前页面。 */
export function useModalViewport() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    let anchor: Element | null = null;
    const resize = new ResizeObserver(() => update());
    const update = () => {
      const next = document.querySelector('[data-modal-anchor="content"]');
      if (anchor !== next) {
        if (anchor) {
          resize.unobserve(anchor);
        }
        if (next) {
          resize.observe(next);
        }
        anchor = next;
      }
      const inset = `${modalViewportOf(document).left}px`;
      if (root.style.getPropertyValue('--modal-content-inset') !== inset) {
        root.style.setProperty('--modal-content-inset', inset);
      }
    };
    const mutations = new MutationObserver(update);
    mutations.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['hidden', 'inert', 'data-modal-anchor'],
    });
    window.addEventListener('resize', update);
    update();
    return () => {
      resize.disconnect();
      mutations.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty('--modal-content-inset');
    };
  }, []);
}
