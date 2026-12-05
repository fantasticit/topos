import { lazy, Suspense, useState, type ComponentProps } from 'react';

import type { AppSettings } from '@/app/composition/AppSettings.js';
import { SettingsShell } from './SettingsShell.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';

/*
 * **只在用户打开时才画的那几块，用到时才加载。**
 *
 * 设置浮层（连同诊断、安全、日期选择器那几页）与它里面那一格插件诊断，从前都是
 * 根组件静态引入的，于是整块进了首屏主包——实测 162 KB（未压缩），而它们要等用户点开
 * 设置才用得上。首次加载也保留设置外框与返回入口，不把空白绘制出来。
 *
 * 懒加载指向具体的组件文件，不指向汇总导出的桶：桶已被首屏静态引入时切不出任何东西。
 */
const Settings = lazy(async () => {
  const module = await import('@/app/composition/AppSettings.js');
  return { default: module.AppSettings };
});

/**
 * **首次打开之后常驻**（`topos-windows-material-plugin-return`）：关闭只把 `open` 置假，
 * 不卸载。插件栏目的 iframe 一旦离开文档就会重新加载，保留表因此必须连同承载它的节点
 * 一起活过「关闭—重开」。首次打开之前仍一个字节都不加载。
 */
export function LazyAppSettings(props: ComponentProps<typeof AppSettings>) {
  const [opened, setOpened] = useState(props.open !== false);
  if (props.open !== false && !opened) {
    setOpened(true);
  }
  if (!opened) {
    return null;
  }
  return (
    <Suspense fallback={<SettingsLoading {...props} />}>
      <Settings {...props} />
    </Suspense>
  );
}

function SettingsLoading(props: ComponentProps<typeof AppSettings>) {
  return (
    <SettingsShell
      open={props.open !== false}
      tab="loading"
      nav={[
        {
          id: 'preferences',
          title: '',
          items: [{ key: 'loading', title: '设置', description: '正在读取设置' }],
        },
      ]}
      pages={[]}
      retained={null}
      renderPage={() => <WaitSkeleton label="正在读取设置" />}
      onPick={() => undefined}
      onClose={() => props.dispatch({ type: 'close-settings' })}
    />
  );
}
