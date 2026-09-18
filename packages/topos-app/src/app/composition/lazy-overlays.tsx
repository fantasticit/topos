import { lazy, Suspense, type ComponentProps } from 'react';

import type { AppSettings } from '@/app/composition/AppSettings.js';
import type { AutomationDiagnostics } from '@topos/plugin-automation/surface/diagnostics/entry.js';

/*
 * **只在用户打开时才画的那几块，用到时才加载。**
 *
 * 设置浮层（连同诊断、安全、记忆、日期选择器那几页）与它里面那一格自动化诊断，从前都是
 * 根组件静态引入的，于是整块进了首屏主包——实测 162 KB（未压缩），而它们要等用户点开
 * 设置才用得上。本地加载一个分包只要几毫秒，占位给空即可。
 *
 * 懒加载指向具体的组件文件，不指向汇总导出的桶：桶已被首屏静态引入时切不出任何东西。
 */
const Settings = lazy(async () => {
  const module = await import('@/app/composition/AppSettings.js');
  return { default: module.AppSettings };
});

const Diagnostics = lazy(async () => {
  const module = await import('@topos/plugin-automation/surface/diagnostics/entry.js');
  return { default: module.AutomationDiagnostics };
});

export function LazyAppSettings(props: ComponentProps<typeof AppSettings>) {
  return (
    <Suspense fallback={null}>
      <Settings {...props} />
    </Suspense>
  );
}

export function LazyAutomationDiagnostics(props: ComponentProps<typeof AutomationDiagnostics>) {
  return (
    <Suspense fallback={null}>
      <Diagnostics {...props} />
    </Suspense>
  );
}
