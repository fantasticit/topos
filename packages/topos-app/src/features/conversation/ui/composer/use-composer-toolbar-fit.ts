import { useCallback, useRef } from 'react';
import { toolbarFitForWidth } from './composer-toolbar-fit.js';

/** 行数只随工具栏可用宽度变化；切换会话不再根据标签试排换行。 */
export function useComposerToolbarFit() {
  const cleanup = useRef<(() => void) | null>(null);
  return useCallback((toolbar: HTMLDivElement | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (toolbar === null) {
      return;
    }
    const update = () => {
      const next = toolbarFitForWidth(toolbar.getBoundingClientRect().width);
      if (toolbar.dataset.toolbarFit !== next) {
        toolbar.dataset.toolbarFit = next;
      }
    };
    update();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    resize?.observe(toolbar);
    cleanup.current = () => resize?.disconnect();
  }, []);
}
