import { useEffect } from 'react';

import { applyWindowChromeFromEnv } from './window-chrome.js';

/**
 * 把窗口外框的结论落到根节点上。**只做一次**——平台和「在不在 Tauri 壳里」
 * 在一个进程的生命周期内不会变，挂依赖只会让它每次重渲都重写一遍属性。
 */
export function useWindowChrome(): void {
  useEffect(() => {
    applyWindowChromeFromEnv(window);
  }, []);
}
