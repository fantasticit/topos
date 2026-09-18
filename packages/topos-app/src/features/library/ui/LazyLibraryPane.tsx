import { lazy, Suspense, type ComponentProps } from 'react';

import type { LibraryPane } from './AppLibrary.js';

/*
 * **「我的文件」整页按路由加载。** 它连同 antd 的表格与树只在用户切到这一页时才用得上，
 * 从前却静态进了首屏主包。
 *
 * 动态引入写在本模块里、指向具体的组件文件：从 `index.ts` 这个桶上动态引入切不出任何
 * 东西——桶已经被首屏静态引入（对话页要用那两个浮层，它们为此搬到了
 * `LibraryOverlays.tsx`）。
 */
/** 先把这一页的分包拉好（空闲时调，见 `app/composition/idle-preload.ts`）。 */
export function preloadLibraryPage(): Promise<unknown> {
  return import('./AppLibrary.js');
}

const Page = lazy(async () => {
  const module = await import('./AppLibrary.js');
  return { default: module.LibraryPane };
});

export function LazyLibraryPane(props: ComponentProps<typeof LibraryPane>) {
  return (
    <Suspense fallback={null}>
      <Page {...props} />
    </Suspense>
  );
}
