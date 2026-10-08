import { connectPluginSurface } from '@topos/plugin-ui-api';

import { mountMemorySurface } from './memory-surface.js';
import './standalone.css';

/** 设置弹窗里「记忆」那一格的 iframe 入口：界面 id 与清单 `declares.surfaces` 那一行一致。 */
const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountMemorySurface(element, () => connectPluginSurface('memory-settings')).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '记忆设置暂时无法打开。请检查插件状态后重试。';
  });
}
