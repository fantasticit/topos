import { connectPluginSurface } from '@topos/plugin-ui-api';

void connectPluginSurface('fixture-appearance').then(() => {
  // 还原插件异步初始化拿到旧外观后再次绘制根节点的竞态。
  setTimeout(() => {
    document.documentElement.dataset['scheme'] = 'light';
    document.documentElement.dataset['bgImage'] = 'off';
    document.documentElement.dataset['latePaint'] = 'done';
  }, 0);
});
