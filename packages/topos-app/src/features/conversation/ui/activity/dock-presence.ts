/**
 * 活动行**离开**时的那一段（design §23.9 S-APP-08d；`control/rules/ux-design-principles.md` Motion）：
 * 内容先淡出 80ms、高度收起 160ms，下方行上移补位。React 一移除就没有东西可动画，这里把
 * 刚离开的行按原位置留一小会儿，标成「正在离开」，动画走完再撤。
 *
 * **减少动态效果下即时移除**：不留残影，也不写 0ms 过渡冒充动画。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { DockItem } from '@/features/conversation/model/activity/active-dock.js';

/** 淡出 80ms + 收起 160ms，与 CSS 的 `dockRowLeave` 同一个总长。 */
export const DOCK_LEAVE_MS = 240;

export interface LeavingRow {
  readonly item: DockItem;
  /** 离开前在列表里的位置（按此插回，下方行才是「上移补位」）。 */
  readonly index: number;
  /** 离开前的高度：收起从这里收到 0。 */
  readonly height: number;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function useLeavingRows(items: readonly DockItem[]): {
  readonly leaving: readonly LeavingRow[];
  /** 挂在每一行 `<li>` 上，记下它此刻的高度。 */
  readonly measure: (rowId: string) => (node: HTMLLIElement | null) => void;
} {
  const heights = useRef(new Map<string, number>());
  const previous = useRef<readonly DockItem[]>(items);
  const [leaving, setLeaving] = useState<readonly LeavingRow[]>([]);
  // 计时器不随下一次重渲取消：动画期间又来一帧，已经在离开的那几行照样按时撤掉。
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  useLayoutEffect(() => {
    const present = new Set(items.map((item) => item.rowId));
    const gone = previous.current.flatMap((item, index) =>
      present.has(item.rowId)
        ? []
        : [{ item, index, height: heights.current.get(item.rowId) ?? 0 }],
    );
    previous.current = items;
    // 回来的行不再算离开（同键在动画期间又到了一帧）。
    setLeaving((current) => {
      const kept = current.filter((row) => !present.has(row.item.rowId));
      return gone.length === 0 && kept.length === current.length ? current : kept;
    });
    if (gone.length === 0 || prefersReducedMotion()) {
      return;
    }
    setLeaving((current) => [...current, ...gone]);
    const ids = new Set(gone.map((row) => row.item.rowId));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setLeaving((current) => current.filter((row) => !ids.has(row.item.rowId)));
    }, DOCK_LEAVE_MS);
    timers.current.add(timer);
  }, [items]);

  const measure = useCallback(
    (rowId: string) => (node: HTMLLIElement | null) => {
      if (node !== null) {
        heights.current.set(rowId, node.offsetHeight);
      }
    },
    [],
  );
  return { leaving, measure };
}
