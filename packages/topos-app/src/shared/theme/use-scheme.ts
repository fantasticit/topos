import { useSyncExternalStore } from 'react';

import type { ColorScheme } from './theme.js';

/**
 * 当前是亮色还是暗色。**判据是根节点上的 `data-scheme`**——`applyAppearance` 写的
 * 就是它，`tokens.css` 的暗色覆盖读的也是它。
 *
 * 为什么不从 React state 往下传：需要它的是 `MarkdownBody`，而那个组件挂在转录行、
 * 请求卡、输入区三条互不相干的路径上。为一个纯呈现的事实穿四层 props，每加一个新的
 * 调用点就要再穿一次——而它本来就是**全局的一件事**，与那几条路径无关。
 *
 * 订阅走 `MutationObserver`：主题切换会重写这个属性，而 CSS 变量能自己跟上、
 * 传给第三方渲染器的配置（Shiki 主题、Mermaid 主题）不能。
 */
function subscribe(onChange: () => void): () => void {
  if (typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: ['data-scheme'],
    attributes: true,
  });
  return () => {
    observer.disconnect();
  };
}

function readScheme(): ColorScheme {
  return document.documentElement.dataset.scheme === 'dark' ? 'dark' : 'light';
}

export function useColorScheme(): ColorScheme {
  /*
   * 服务端快照恒为亮色：这份界面只跑在浏览器里，而 `useSyncExternalStore` 仍要求
   * 给一个不读 DOM 的快照——`document` 在那一侧不存在。
   */
  return useSyncExternalStore(subscribe, readScheme, () => 'light');
}
