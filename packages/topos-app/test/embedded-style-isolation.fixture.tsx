/**
 * 宿主侧夹具：一枚用宿主主题渲染的 antd 按钮（相当于侧栏的一级入口），
 * 加一个按需装载 embedded 包的入口。不认识任何具体插件。
 */
import { Button, ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

interface EmbeddedModule {
  readonly mountPluginSurface: (element: HTMLElement) => () => void;
}

declare global {
  interface Window {
    __mountEmbedded: (url: string) => Promise<() => void>;
    __unmountEmbedded: () => void;
  }
}

window.__mountEmbedded = async (url) => {
  const module = (await import(/* @vite-ignore */ url)) as EmbeddedModule;
  const element = document.createElement('div');
  document.body.append(element);
  const unmount = module.mountPluginSurface(element);
  return () => {
    unmount();
    element.remove();
  };
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme('light')}>
    <nav data-fixture-nav="true" style={{ width: 216 }}>
      <Button type="text" block data-fixture-entry="true">
        入口
      </Button>
    </nav>
  </ConfigProvider>,
);
