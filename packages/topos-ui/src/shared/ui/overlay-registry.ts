import { useEffect } from 'react';

/**
 * **谁开着浮层，由应用自己记账。**
 *
 * 从前是去猜 antd 的 DOM：浮层关掉之后节点仍然留着，只能靠「外层包装有没有被挂上收起
 * 标记」来分辨开和关。那个标记是出场动画结束时才写的，而 `Modal` 没有 `motionDeadline`
 * ——真实浏览器里只要 `transitionend` / `animationend` 不来（出场途中祖先被置
 * `display: none` 一类），标记就永远写不上，一个已经关掉的对话框会被读成「还开着」，
 * 那一屏的应用快捷键随之全部失效。
 *
 * 记账没有这个问题：开合是应用自己发起的，不经过任何动画。
 */
let openCount = 0;

export function registerOpenOverlay(): () => void {
  openCount += 1;
  let released = false;
  return () => {
    // 重复释放不许把计数拖到负数——那会让后面真正开着的浮层被当成没开。
    if (released) {
      return;
    }
    released = true;
    openCount -= 1;
  };
}

export function openOverlayCount(): number {
  return openCount;
}

/** 组件形态的登记：`open` 为真的整个期间算一次，卸载时一并释放。 */
export function useOpenOverlay(open: boolean): void {
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    return registerOpenOverlay();
  }, [open]);
}
