export const PIN_SLACK_PX = 32;

export function isPinnedToBottom(
  box: {
    readonly scrollTop: number;
    readonly clientHeight: number;
    readonly scrollHeight: number;
  },
  slack = PIN_SLACK_PX,
): boolean {
  return box.scrollHeight - box.clientHeight - box.scrollTop <= slack;
}

export function pinToBottom(el: HTMLElement): void {
  el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
}

/** 贴底时内容变高就跟着滚；人已经往上翻则不动。 */
export function followPinned(el: HTMLElement, wasPinned: boolean): boolean {
  if (wasPinned) {
    pinToBottom(el);
  }
  return isPinnedToBottom(el);
}

export function watchPinned(pane: HTMLElement, onChange: (pinned: boolean) => void): () => void {
  let pinned = isPinnedToBottom(pane);
  const emit = (): void => {
    pinned = isPinnedToBottom(pane);
    onChange(pinned);
  };
  const follow = (): void => {
    pinned = followPinned(pane, pinned);
    onChange(pinned);
  };
  emit();
  pane.addEventListener('scroll', emit, { passive: true });
  const Observer = globalThis.ResizeObserver;
  if (typeof Observer !== 'function') {
    return () => {
      pane.removeEventListener('scroll', emit);
    };
  }
  const observer = new Observer(follow);
  observer.observe(pane);
  const child = pane.firstElementChild;
  if (child !== null) {
    observer.observe(child);
  }
  return () => {
    pane.removeEventListener('scroll', emit);
    observer.disconnect();
  };
}
