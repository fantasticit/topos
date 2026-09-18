import { useEffect } from 'react';

import { preloadLibraryPage } from '@/features/library/index.js';

/**
 * **按需加载的那几块，空闲时先拉好。**
 *
 * 设置浮层、「我的文件」、目录页改成了按需加载（`lazy-overlays.tsx`、`lazy-routes.tsx`、
 * `LazyLibraryPane`），首屏因此少解析一大截。代价是第一次打开时要等一次本地分包
 * 加载——此处在首帧之后的空闲时间先拉好，解析不挤首帧，第一次打开也不必等。
 *
 * 插件页不在此列：它们随能力开关启停，多数用户只开其中一两个，点开时再拉即可。
 * 失败不处置：预取只是提前，真正打开时那一次加载会照常重试、照常报错。
 */
export function useIdlePreload(): void {
  useEffect(() => {
    const preload = () => {
      for (const load of PRELOADS) {
        void load().catch(() => undefined);
      }
    };
    const globals = window as {
      requestIdleCallback?: (callback: () => void) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    // WebKit（macOS 桌面壳）没有 `requestIdleCallback`，退回一个短延时。
    if (globals.requestIdleCallback !== undefined) {
      const handle = globals.requestIdleCallback(preload);
      return () => globals.cancelIdleCallback?.(handle);
    }
    const timer = setTimeout(preload, FALLBACK_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
}

const FALLBACK_DELAY_MS = 1500;

const PRELOADS: readonly (() => Promise<unknown>)[] = [
  () => import('@/app/composition/AppSettings.js'),
  () => import('@/app/composition/AppPanes.js'),
  preloadLibraryPage,
];
