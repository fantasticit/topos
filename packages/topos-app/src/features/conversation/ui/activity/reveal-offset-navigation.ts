type RevealOffset = Readonly<{ key: string; top: number; height: number }>;

const snapshots = new WeakMap<Element, ReadonlyMap<string, RevealOffset>>();

export function setRevealOffsets(group: Element, offsets: readonly RevealOffset[]): void {
  snapshots.set(group, new Map(offsets.map((offset) => [offset.key, offset])));
}

export function clearRevealOffsets(group: Element): void {
  snapshots.delete(group);
}

/** 当前组与滚动容器的位置实时测量，避免缓存屏幕坐标。 */
export function scrollToRevealOffset(group: Element, key: string): boolean {
  const offset = snapshots.get(group)?.get(key);
  const pane = group.closest<HTMLElement>('[data-scroll-pane]');
  if (
    offset === undefined ||
    pane === null ||
    group.getAttribute('data-live-instance') !== 'ready'
  ) {
    return false;
  }
  const groupTop = group.getBoundingClientRect().top;
  const paneTop = pane.getBoundingClientRect().top;
  const desiredTop = pane.scrollTop + groupTop - paneTop + offset.top;
  const alignment = offset.height > pane.clientHeight ? 0 : (pane.clientHeight - offset.height) / 2;
  const maxScroll = Math.max(0, pane.scrollHeight - pane.clientHeight);
  pane.scrollTop = Math.min(maxScroll, Math.max(0, desiredTop - alignment));
  return true;
}
