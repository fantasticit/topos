import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';

import { WEB_SETTINGS_SURFACE } from '../settings-contract.js';
import { paintSurfaceRoot, surfaceAppearanceOf } from './appearance.js';
import { createWebSettingsPort } from './settings-port.js';
import { WebSettings } from './ui/WebSettings.js';
import './standalone.css';

export async function mountWebSettingsSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ??
    (await connectPluginSurface(WEB_SETTINGS_SURFACE.id, { waitForThemeCommit: true }));
  const appearance = await surfaceAppearanceOf(client);
  if (ownsClient) {
    paintSurfaceRoot(document.documentElement, appearance);
  }
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <WebSettings port={createWebSettingsPort(client)} />
    </SurfaceConfigProvider>,
  );
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element =
  typeof document === 'undefined'
    ? null
    : document.querySelector<HTMLElement>('[data-plugin-standalone="web"]');
if (element !== null) {
  void mountWebSettingsSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '网页访问的配置暂时无法打开。请返回「插件」页检查该插件的状态后重试。';
  });
}
