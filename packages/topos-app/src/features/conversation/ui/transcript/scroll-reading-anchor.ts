// 两个滚动写入者共享操作来源，避免一个保留阅读位置、另一个再次强制贴底。
const readingPanes = new WeakSet<HTMLElement>();

export function isReadingExpansion(pane: HTMLElement): boolean {
  return readingPanes.has(pane);
}

/** 新转录帧或显式回到最新恢复跟随资格，是否贴底仍由调用方判定。 */
export function resumeContentFollow(pane: HTMLElement): void {
  readingPanes.delete(pane);
}

/** 在 React 改变展开状态之前标记来源；不依赖 ResizeObserver 和 scroll 的先后顺序。 */
export function watchReadingExpansion(pane: HTMLElement): () => void {
  const capture = (event: Event): void => {
    if (event instanceof KeyboardEvent && event.key !== 'Enter' && event.key !== ' ') {
      return;
    }
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest('[data-turn-process-summary], [data-process-toggle]') !== null
    ) {
      readingPanes.add(pane);
    }
  };
  pane.addEventListener('click', capture, true);
  pane.addEventListener('keydown', capture, true);
  return () => {
    pane.removeEventListener('click', capture, true);
    pane.removeEventListener('keydown', capture, true);
  };
}
