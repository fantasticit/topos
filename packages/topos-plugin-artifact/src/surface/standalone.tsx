import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { connectPluginSurface } from '@topos/plugin-ui-api';

import { mountLibrarySurface } from './library-surface.js';
import { LIBRARY_SURFACE_ID } from './surface-id.js';
import './standalone.css';

/** 「我的文件」route 槽的 iframe 入口：界面 id 与清单 `declares.surfaces` 那一行一致。 */
export function mount(element: HTMLElement): Promise<() => void> {
  return mountLibrarySurface(element, () =>
    connectPluginSurface(LIBRARY_SURFACE_ID, { waitForThemeCommit: true }),
  );
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mount(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '「我的文件」暂时无法打开。请检查插件状态后重试。';
  });
}
