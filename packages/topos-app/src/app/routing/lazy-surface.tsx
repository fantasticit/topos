import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { lazy, Suspense, useState, type ComponentType } from 'react';

import type { SurfaceDefinition, SurfaceProps } from '@topos/ui/surface.js';

/**
 * **元数据同步可读、页面组件按需加载**的插件页定义。
 *
 * 侧栏、布局与能力标签只要元数据（名字、图标、布局），页面组件在用户点开之前用不上；
 * 把它静态引入，插件页连同各自的大型依赖就会全部进入首屏主包。
 *
 * **第一次激活才加载，之后一直挂着。** 未激活时不挂载懒组件（挂上就会去拉分包，只是把
 * 成本挪到首帧之后）；激活过一次就留着，切走再切回来不必重新加载，页面自己在未激活
 * 时持有的状态（例如插件那份快照）也照旧保留——与静态引入时的行为一致。
 *
 * 懒加载要指向具体的入口文件，不能指向汇总导出的桶文件：桶已经被首屏静态引入时，
 * 动态引入它切不出任何东西。
 */
export function lazySurface(
  metadata: Omit<SurfaceDefinition, 'Component'>,
  load: () => Promise<ComponentType<SurfaceProps>>,
): SurfaceDefinition {
  const Page = lazy(async () => ({ default: await load() }));
  function Surface(props: SurfaceProps) {
    const [visited, setVisited] = useState(props.active);
    if (props.active && !visited) {
      setVisited(true);
    }
    if (!visited && !props.active) {
      return null;
    }
    return (
      <Suspense fallback={<WaitSkeleton label="正在打开界面" />}>
        <Page {...props} />
      </Suspense>
    );
  }
  return { ...metadata, Component: Surface };
}
