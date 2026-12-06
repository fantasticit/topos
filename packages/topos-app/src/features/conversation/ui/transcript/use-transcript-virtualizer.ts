import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { flushSync } from 'react-dom';

import {
  isReadingExpansion,
  resumeContentFollow,
  watchReadingExpansion,
} from '@/features/conversation/ui/transcript/scroll-reading-anchor.js';
import {
  attachFollowIntent,
  isFollowing,
  setFollowing,
} from '@/features/conversation/ui/transcript/scroll-follow.js';

const FALLBACK_VIEWPORT_HEIGHT = 800;
const OVERSCAN_PX = 800;
const POSITION_EPSILON_PX = 0.5;

export type TranscriptVirtualItem = {
  readonly index: number;
  readonly key: string;
  readonly size: number;
  readonly start: number;
};

type VirtualLayout = {
  readonly items: readonly TranscriptVirtualItem[];
  readonly totalSize: number;
};

type Viewport = {
  readonly height: number;
  readonly top: number;
};

type VirtualRefs = {
  readonly canvas: MutableRefObject<HTMLElement | null>;
  readonly layout: MutableRefObject<VirtualLayout>;
  readonly pane: MutableRefObject<HTMLElement | null>;
  readonly viewport: MutableRefObject<Viewport>;
};

function layoutOf(
  keys: readonly string[],
  measured: ReadonlyMap<string, number>,
  estimateSize: (index: number) => number,
): VirtualLayout {
  let start = 0;
  const items = keys.map((key, index) => {
    const size = measured.get(key) ?? estimateSize(index);
    const item = { index, key, size, start };
    start += size;
    return item;
  });
  return { items, totalSize: start };
}

// 高度累加后的区间按终点有序，避免每次滚动扫描整段历史。
function firstIntersectingIndex(items: readonly TranscriptVirtualItem[], top: number): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const item = items[middle];
    if (item !== undefined && item.start + item.size < top) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

export function activeTranscriptKey(layout: VirtualLayout, viewport: Viewport): string | undefined {
  const first = layout.items[0];
  const last = layout.items.at(-1);
  if (first === undefined || last === undefined) {
    return undefined;
  }
  const maxTop = Math.max(0, layout.totalSize - viewport.height);
  const top = Math.min(Math.max(0, viewport.top), maxTop);
  if (maxTop <= POSITION_EPSILON_PX || top <= POSITION_EPSILON_PX) {
    return first.key;
  }
  if (top >= maxTop - POSITION_EPSILON_PX) {
    return last.key;
  }
  const readingLine = top + viewport.height / 2;
  let index = firstIntersectingIndex(layout.items, readingLine);
  while (index < layout.items.length) {
    const item = layout.items[index];
    if (item !== undefined && item.start <= readingLine && item.start + item.size > readingLine) {
      return item.key;
    }
    index += 1;
  }
  return last.key;
}

/** 只返回视口与缓冲区相交的轮次。 */
export function visibleTranscriptItems(
  layout: VirtualLayout,
  viewport: Viewport,
): readonly TranscriptVirtualItem[] {
  const top = Math.max(0, viewport.top - OVERSCAN_PX);
  const bottom = viewport.top + viewport.height + OVERSCAN_PX;
  const visible: TranscriptVirtualItem[] = [];
  for (
    let index = firstIntersectingIndex(layout.items, top);
    index < layout.items.length;
    index += 1
  ) {
    const item = layout.items[index];
    if (item === undefined || item.start > bottom) {
      break;
    }
    visible.push(item);
  }
  return visible;
}

function mountedTarget(pane: HTMLElement, key: string): HTMLElement | undefined {
  return [...pane.querySelectorAll<HTMLElement>('[data-outline-target]')].find(
    (node) => node.dataset.outlineTarget === key,
  );
}

function useVirtualViewport(
  totalSize: number,
  refs: VirtualRefs,
  followKey: number | string | undefined,
) {
  const [viewport, setViewport] = useState<Viewport>(() => ({
    height: FALLBACK_VIEWPORT_HEIGHT,
    top: Math.max(0, totalSize - FALLBACK_VIEWPORT_HEIGHT),
  }));
  refs.viewport.current = viewport;
  const initializedRef = useRef(false);
  const canvasMargin = useCallback(() => {
    const pane = refs.pane.current;
    const canvas = refs.canvas.current;
    if (pane === null || canvas === null) {
      return 0;
    }
    return canvas.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
  }, [refs.canvas, refs.pane]);
  const readViewport = useCallback(() => {
    const pane = refs.pane.current;
    if (pane === null) {
      return;
    }
    const next = {
      height: pane.clientHeight || FALLBACK_VIEWPORT_HEIGHT,
      top: Math.max(0, pane.scrollTop - canvasMargin()),
    };
    refs.viewport.current = next;
    setViewport(next);
  }, [canvasMargin, refs.pane, refs.viewport]);

  useLayoutEffect(() => {
    const pane = refs.pane.current;
    if (pane === null) {
      return undefined;
    }
    const stopReading = watchReadingExpansion(pane);
    const stopIntent = attachFollowIntent(pane);
    let frame = 0;
    const update = (): void => {
      if (frame !== 0) {
        cancelAnimationFrame(frame);
      }
      frame = requestAnimationFrame(readViewport);
    };
    pane.addEventListener('scroll', update, { passive: true });
    const Observer = globalThis.ResizeObserver;
    const resize = typeof Observer === 'function' ? new Observer(readViewport) : null;
    resize?.observe(pane);
    return () => {
      stopReading();
      stopIntent();
      pane.removeEventListener('scroll', update);
      resize?.disconnect();
      if (frame !== 0) {
        cancelAnimationFrame(frame);
      }
    };
  }, [readViewport, refs.pane]);

  useLayoutEffect(() => {
    const pane = refs.pane.current;
    if (pane !== null) {
      resumeContentFollow(pane);
    }
  }, [followKey, refs.pane]);

  useLayoutEffect(() => {
    const pane = refs.pane.current;
    if (pane === null) {
      return;
    }
    const height = pane.clientHeight || FALLBACK_VIEWPORT_HEIGHT;
    // 是否跟随只问 `scroll-follow.ts` 那一个状态源，不在这里另按距离判一次。
    if (initializedRef.current && (!isFollowing(pane) || isReadingExpansion(pane))) {
      readViewport();
      return;
    }
    initializedRef.current = true;
    pane.scrollTop = pane.scrollHeight;
    const measuredTop = Math.max(0, pane.scrollTop - canvasMargin());
    const next = {
      height,
      top: pane.scrollHeight > height ? measuredTop : Math.max(0, totalSize - height),
    };
    refs.viewport.current = next;
    setViewport(next);
  }, [canvasMargin, readViewport, refs.pane, refs.viewport, totalSize]);

  return { canvasMargin, setViewport, viewport };
}

/**
 * Markdown 内部也会独立提交，不经过这里的 React 提交。**只量变了的那几轮，每帧一次**：
 * 从前每条变动都在 `flushSync` 里把所有已挂载轮次 `getBoundingClientRect` 一遍，流式时
 * 每个 token 一次同步布局。现在记下变动落在哪几轮，下一帧绘制前合并量一次；尺寸观察
 * 那一路照常兜底图片解码一类不触发变动的变化。
 */
function watchTurnMutations(
  canvas: HTMLElement,
  nodes: ReadonlyMap<number, HTMLElement>,
  updateSize: (index: number, size: number) => void,
): () => void {
  const dirty = new Set<HTMLElement>();
  let frame = 0;
  const measure = (): void => {
    frame = 0;
    const changed = [...dirty];
    dirty.clear();
    flushSync(() => {
      for (const node of changed) {
        const index = Number(node.dataset.virtualIndex);
        if (nodes.get(index) === node) {
          updateSize(index, node.getBoundingClientRect().height);
        }
      }
    });
  };
  const mutations = new MutationObserver((records) => {
    for (const record of records) {
      const target = record.target instanceof Element ? record.target : record.target.parentElement;
      const turn = target?.closest<HTMLElement>('[data-virtual-index]');
      if (turn !== null && turn !== undefined) {
        dirty.add(turn);
      }
    }
    if (dirty.size > 0 && frame === 0) {
      frame = requestAnimationFrame(measure);
    }
  });
  mutations.observe(canvas, { childList: true, characterData: true, subtree: true });
  return () => {
    mutations.disconnect();
    if (frame !== 0) {
      cancelAnimationFrame(frame);
    }
  };
}

function useTurnMeasurements(keys: readonly string[], refs: VirtualRefs) {
  const measuredRef = useRef(new Map<string, number>());
  if (measuredRef.current.size > keys.length + 50) {
    const active = new Set(keys);
    for (const key of measuredRef.current.keys()) {
      if (!active.has(key)) {
        measuredRef.current.delete(key);
      }
    }
  }
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const [version, setVersion] = useState(0);
  const nodesRef = useRef(new Map<number, HTMLElement>());
  const observerRef = useRef<ResizeObserver | null>(null);
  const updateSize = useCallback(
    (index: number, size: number) => {
      const key = keysRef.current[index];
      const item = refs.layout.current.items[index];
      if (key === undefined || item === undefined || size <= 0) {
        return;
      }
      const previous = measuredRef.current.get(key) ?? item.size;
      if (Math.abs(previous - size) < 0.5) {
        return;
      }
      measuredRef.current.set(key, size);
      const delta = size - previous;
      const pane = refs.pane.current;
      if (pane !== null && item.start + previous <= refs.viewport.current.top) {
        pane.scrollTop += delta;
        refs.viewport.current = {
          ...refs.viewport.current,
          top: refs.viewport.current.top + delta,
        };
      }
      setVersion((current) => current + 1);
    },
    [refs.layout, refs.pane, refs.viewport],
  );

  useLayoutEffect(() => {
    const canvas = refs.canvas.current;
    return canvas === null ? undefined : watchTurnMutations(canvas, nodesRef.current, updateSize);
  }, [refs.canvas, updateSize]);

  useLayoutEffect(() => {
    const Observer = globalThis.ResizeObserver;
    if (typeof Observer !== 'function') {
      return undefined;
    }
    const observer = new Observer((entries) => {
      // 图片解码等浏览器更新不经过 React 提交；整批测量也必须在本次绘制前落地。
      flushSync(() => {
        for (const entry of entries) {
          const node = entry.target as HTMLElement;
          const index = Number(node.dataset.virtualIndex);
          updateSize(
            index,
            entry.borderBoxSize[0]?.blockSize ?? node.getBoundingClientRect().height,
          );
        }
      });
    });
    observerRef.current = observer;
    for (const node of nodesRef.current.values()) {
      observer.observe(node);
    }
    return () => {
      observerRef.current = null;
      observer.disconnect();
    };
  }, [updateSize]);

  const measureElement = useCallback(
    (index: number, node: HTMLElement | null) => {
      const previous = nodesRef.current.get(index);
      if (previous !== undefined && previous !== node) {
        observerRef.current?.unobserve(previous);
        nodesRef.current.delete(index);
      }
      if (node === null) {
        return;
      }
      nodesRef.current.set(index, node);
      observerRef.current?.observe(node);
      updateSize(index, node.getBoundingClientRect().height);
    },
    [updateSize],
  );
  return { measured: measuredRef.current, measureElement, version };
}

function useVirtualNavigation(
  keys: readonly string[],
  visibleItems: readonly TranscriptVirtualItem[],
  refs: VirtualRefs,
  canvasMargin: () => number,
  setViewport: (next: Viewport) => void,
) {
  const pendingRef = useRef<string | null>(null);
  const settleFrameRef = useRef(0);
  const setVirtualTop = useCallback(
    (top: number) => {
      const pane = refs.pane.current;
      if (pane === null) {
        return false;
      }
      pane.scrollTop = canvasMargin() + Math.max(0, top);
      const nextTop = Math.max(0, pane.scrollTop - canvasMargin());
      if (Math.abs(nextTop - refs.viewport.current.top) <= POSITION_EPSILON_PX) {
        return false;
      }
      const next = {
        ...refs.viewport.current,
        top: nextTop,
      };
      refs.viewport.current = next;
      setViewport(next);
      return true;
    },
    [canvasMargin, refs.pane, refs.viewport, setViewport],
  );
  const centerMountedTarget = useCallback(
    (key: string) => {
      const pane = refs.pane.current;
      if (pane === null) {
        return false;
      }
      const target = mountedTarget(pane, key);
      if (target === undefined) {
        return false;
      }
      const paneBox = pane.getBoundingClientRect();
      const targetBox = target.getBoundingClientRect();
      const delta = targetBox.top + targetBox.height / 2 - (paneBox.top + paneBox.height / 2);
      if (Math.abs(delta) > POSITION_EPSILON_PX) {
        setVirtualTop(refs.viewport.current.top + delta);
      }
      return true;
    },
    [refs.pane, refs.viewport, setVirtualTop],
  );
  useLayoutEffect(() => {
    const key = pendingRef.current;
    if (key === null || !centerMountedTarget(key)) {
      return undefined;
    }
    if (settleFrameRef.current !== 0) {
      cancelAnimationFrame(settleFrameRef.current);
    }
    settleFrameRef.current = requestAnimationFrame(() => {
      if (pendingRef.current === key) {
        centerMountedTarget(key);
        pendingRef.current = null;
      }
      settleFrameRef.current = 0;
    });
    return () => {
      if (settleFrameRef.current !== 0) {
        cancelAnimationFrame(settleFrameRef.current);
        settleFrameRef.current = 0;
      }
    };
  }, [centerMountedTarget, visibleItems]);
  return useCallback(
    (key: string) => {
      const pane = refs.pane.current;
      const item = refs.layout.current.items[keys.indexOf(key)];
      if (pane === null || item === undefined) {
        return;
      }
      // 跳到某一条就是「我要看这里」：解除跟随，流式内容不再把视图拽回底部。
      setFollowing(pane, false);
      pendingRef.current = key;
      const top = Math.max(0, item.start - refs.viewport.current.height / 2 + item.size / 2);
      if (!setVirtualTop(top)) {
        pendingRef.current = null;
      }
    },
    [keys, refs.layout, refs.pane, refs.viewport, setVirtualTop],
  );
}

/** 动态高度的转录虚拟器：只创建当前视口附近的轮次。 */
export function useTranscriptVirtualizer(input: {
  readonly estimateSize: (index: number) => number;
  readonly keys: readonly string[];
  readonly followKey?: number | string;
}) {
  const canvas = useRef<HTMLElement | null>(null);
  const layoutRef = useRef<VirtualLayout>({ items: [], totalSize: 0 });
  const pane = useRef<HTMLElement | null>(null);
  const viewport = useRef<Viewport>({ height: FALLBACK_VIEWPORT_HEIGHT, top: 0 });
  const refs: VirtualRefs = useMemo(
    () => ({ canvas, layout: layoutRef, pane, viewport }),
    [canvas, layoutRef, pane, viewport],
  );
  const measurement = useTurnMeasurements(input.keys, refs);
  const layout = useMemo(() => {
    void measurement.version;
    return layoutOf(input.keys, measurement.measured, input.estimateSize);
  }, [input.estimateSize, input.keys, measurement.measured, measurement.version]);
  refs.layout.current = layout;
  const view = useVirtualViewport(layout.totalSize, refs, input.followKey);
  const visibleItems = useMemo(() => {
    const top = Math.min(view.viewport.top, Math.max(0, layout.totalSize - view.viewport.height));
    return visibleTranscriptItems(layout, { ...view.viewport, top });
  }, [layout, view.viewport]);
  const activeKey = useMemo(
    () => activeTranscriptKey(layout, view.viewport),
    [layout, view.viewport],
  );
  const scrollToKey = useVirtualNavigation(
    input.keys,
    visibleItems,
    refs,
    view.canvasMargin,
    view.setViewport,
  );
  const setCanvas = useCallback(
    (node: HTMLElement | null) => {
      refs.canvas.current = node;
    },
    [refs.canvas],
  );
  const setPane = useCallback(
    (node: HTMLElement | null) => {
      refs.pane.current = node;
    },
    [refs.pane],
  );
  return {
    activeKey,
    measureElement: measurement.measureElement,
    scrollToKey,
    setCanvas,
    setPane,
    totalSize: layout.totalSize,
    visibleItems,
  };
}
