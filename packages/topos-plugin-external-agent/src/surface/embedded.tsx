import { surfaceRootOptions } from '@topos/plugin-ui-api';
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from './data/port.js';
import { RuntimesPage } from './entries/center.js';
import { surfaceAppearanceOf } from './shared/platform.js';
import './shared/surface.css';

/** route 槽的嵌入式入口；平台只传通用元素与协议客户端。 */
export async function mountPluginSurface(
  element: HTMLElement,
  client: PluginSurfaceClient,
): Promise<() => void> {
  const initialCatalog = createExternalAgentPort(client).list();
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
      <RuntimesPage client={client} initialCatalog={initialCatalog} />
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}
