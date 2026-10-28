import { useEffect } from 'react';

import { applyNativeChrome } from './native-chrome.js';
import { applyWindowChromeFromEnv } from './window-chrome.js';
import { connectNativeMaterial } from './native-material.js';

/**
 * 把窗口外框的结论落到根节点上。**只做一次**——平台和「在不在 Tauri 壳里」
 * 在一个进程的生命周期内不会变，挂依赖只会让它每次重渲都重写一遍属性。
 *
 * 「不许整屏选蓝、右键不弹浏览器菜单」也走这里（`native-chrome.ts`）：那与标题栏
 * 留白、滚动条样式是同一件事——**这个窗口该长成什么样**，判据也是同一个
 * （`isTauriRuntime`）。分成两个 hook 只会让下一个人问"为什么有两处在写根节点属性"。
 *
 * 它返回撤销句柄，所以这里必须收：开发期的热替换会把这个 effect 重跑一遍，不收
 * 就每跑一次多挂一个 `contextmenu` 监听。
 */
export function useWindowChrome(): void {
  useEffect(() => {
    applyWindowChromeFromEnv(window);
    const disconnectNativeChrome = applyNativeChrome(window);
    const disconnectNativeMaterial = connectNativeMaterial(window);
    return () => {
      disconnectNativeMaterial();
      disconnectNativeChrome();
    };
  }, []);
}
