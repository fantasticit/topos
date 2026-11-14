import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { lazy, Suspense, type ComponentProps } from 'react';

import type { PluginsPane } from '@/app/composition/AppPanes.js';

/*
 * **插件 / 扩展能力 / 专家目录那几页按路由加载**。它们只在
 * 用户切到对应路由时才用得上，从前都静态进了首屏主包。首屏要用的起始页为此搬到了
 * `Launchpad.tsx`——打包按文件切分，同住一个文件就切不开。
 */

const Plugins = lazy(async () => {
  const module = await import('@/app/composition/AppPanes.js');
  return { default: module.PluginsPane };
});

export function LazyPluginsPane(props: ComponentProps<typeof PluginsPane>) {
  return (
    <Suspense fallback={<WaitSkeleton label="正在打开页面" />}>
      <Plugins {...props} />
    </Suspense>
  );
}
