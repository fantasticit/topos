import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/**
 * 对话目录的跳转（U03）：经虚拟器 `scrollToKey` 把那一轮挂出来，挂上之后把焦点交给该轮
 * 的用户消息。
 *
 * 屏幕外的轮次不在 DOM 里，跳转那一刻还找不到它；等虚拟器换了可见项再找一次。焦点移动
 * 不再滚动（`preventScroll`）——位置已由虚拟器定好，浏览器再按焦点滚一次会把它推离中线。
 */
export function useOutlineJump(
  pane: HTMLElement | null,
  scrollToKey: (key: string) => void,
  visibleItems: unknown,
): (id: string) => void {
  const pending = useRef<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const focusMounted = useCallback(() => {
    const id = pending.current;
    if (id === null || pane === null) {
      return;
    }
    const target = [...pane.querySelectorAll<HTMLElement>('[data-outline-target]')].find(
      (node) => node.dataset.outlineTarget === id,
    );
    if (target !== undefined) {
      pending.current = null;
      target.focus({ preventScroll: true });
    }
  }, [pane]);
  useLayoutEffect(() => {
    focusMounted();
  }, [focusMounted, visibleItems, attempt]);
  return useCallback(
    (id: string) => {
      pending.current = id;
      scrollToKey(id);
      setAttempt((value) => value + 1);
    },
    [scrollToKey],
  );
}
