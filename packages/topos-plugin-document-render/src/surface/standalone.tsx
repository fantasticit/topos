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

import { paintSurfaceRoot, surfaceAppearanceOf } from './appearance.js';
import { createSettingsPort } from './settings-port.js';
import { DocumentRenderSettings } from './ui/DocumentRenderSettings.js';
import './standalone.css';

export async function mountDocumentRenderSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ??
    (await connectPluginSurface('document-render-settings', { waitForThemeCommit: true }));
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
      <DocumentRenderSettings port={createSettingsPort(client)} />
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
    : document.querySelector<HTMLElement>('[data-plugin-standalone="document-render"]');
if (element !== null) {
  void mountDocumentRenderSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '文档渲染的配置暂时无法打开。请返回「插件」页检查该插件的状态后重试。';
  });
}
