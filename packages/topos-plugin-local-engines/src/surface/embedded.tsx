import { surfaceRootOptions } from '@topos/plugin-ui-api';
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { ExtraDirsAction } from './composer/ExtraDirsAction.js';
import { createLocalEnginesPort } from './data/port.js';
import { surfaceAppearanceOf } from './shared/platform.js';
import { EngineSettings } from './ui/EngineSettings.js';
import './shared/surface.css';

/** 插件设置页（settings 槽）的嵌入式入口；平台只传通用元素与协议客户端。 */
export async function mountPluginSurface(
  element: HTMLElement,
  client: PluginSurfaceClient,
): Promise<() => void> {
  const port = createLocalEnginesPort(client);
  const initialCatalog = port.list();
  void initialCatalog.catch(() => undefined);
  const appearance = await surfaceAppearanceOf(client);
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <EngineSettings port={port} initialCatalog={initialCatalog} />
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}

/** 输入框工具条「附加目录」（composer-addon，action，E8）的嵌入式入口。 */
export async function mountExtraDirs(
  element: HTMLElement,
  client: PluginSurfaceClient,
): Promise<() => void> {
  const appearance = await surfaceAppearanceOf(client);
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <ExtraDirsAction client={client} />
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}
