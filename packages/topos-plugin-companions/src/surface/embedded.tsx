import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { createPort } from './port.js';
import { CompanionApp } from './CompanionApp.js';
import './standalone.css';

export async function mountPluginSurface(element: HTMLElement, client: PluginSurfaceClient) {
  const [scope, input, appearance] = await Promise.all([
    client.call('workspace.list') as Promise<{ currentWorkspaceId: string | null }>,
    client.call('surface.panel') as Promise<{ input?: Record<string, unknown> }>,
    client.call('appearance.tokens') as Promise<{ appearance?: { scheme?: string } }>,
  ]);
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      scheme={appearance.appearance?.scheme === 'dark' ? 'dark' : 'light'}
    >
      <CompanionApp
        port={createPort(client, scope.currentWorkspaceId ?? '')}
        input={input.input ?? {}}
      />
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}
