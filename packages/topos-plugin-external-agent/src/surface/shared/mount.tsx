/**
 * 本插件每一块隔离界面的启动：连上平台、取外观、把亮暗与字号落到文档根上，再交给各自的界面画。
 * 连不上或抛错时在根上标 `data-surface-state="failed"`，平台据它画「未能加载」（§23.7 三态）。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

import { paintSurfaceRoot, surfaceAppearanceOf, type SurfaceAppearance } from './platform.js';
import './surface.css';

const BUTTON_CONFIG = { autoInsertSpace: false } as const;

type Prepared<Data> = Data extends undefined ? undefined : Promise<Data>;

export async function mountSurface<Data = undefined>(
  surfaceId: string,
  render: (
    client: PluginSurfaceClient,
    appearance: SurfaceAppearance,
    root: HTMLElement,
    prepared: Prepared<Data>,
  ) => ReactNode,
  preload?: ((client: PluginSurfaceClient) => Promise<Data>) | undefined,
): Promise<void> {
  const element = document.querySelector<HTMLElement>('#root');
  if (element === null) {
    return;
  }
  try {
    const client = await connectPluginSurface(surfaceId);
    const prepared = preload?.(client) as Prepared<Data>;
    void prepared?.catch(() => undefined);
    const appearance = await surfaceAppearanceOf(client);
    paintSurfaceRoot(document.documentElement, appearance);
    createRoot(element).render(
      <ConfigProvider
        locale={zhCN}
        theme={antdTheme(appearance.scheme, appearance.typeSize)}
        button={BUTTON_CONFIG}
      >
        {render(client, appearance, element, prepared)}
      </ConfigProvider>,
    );
  } catch {
    element.dataset['surfaceState'] = 'failed';
  }
}
