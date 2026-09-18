import { lazy, Suspense, type ComponentProps } from 'react';

import type { ConnectorsPane } from '@/app/composition/AppPanes.js';

/*
 * **插件 / 技能 / 专家目录那几页按路由加载**（连同 MCP、能力、连接器几块）。它们只在
 * 用户切到对应路由时才用得上，从前都静态进了首屏主包。首屏要用的起始页为此搬到了
 * `Launchpad.tsx`——打包按文件切分，同住一个文件就切不开。「我的文件」那一页的包装
 * 住在它自己的模块里（`features/library` 的 `LazyLibraryPane`）。
 */

const Connectors = lazy(async () => {
  const module = await import('@/app/composition/AppPanes.js');
  return { default: module.ConnectorsPane };
});

export function LazyConnectorsPane(props: ComponentProps<typeof ConnectorsPane>) {
  return (
    <Suspense fallback={null}>
      <Connectors {...props} />
    </Suspense>
  );
}
