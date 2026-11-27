import { createRoot } from 'react-dom/client';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { LocalInferenceSettings } from './LocalInferenceSettings.js';
/** 独立根复用宿主主题，卸载只释放界面，不撤销后台已确认的拉取。 */
export function mountPluginSurface(element: HTMLElement, client: PluginSurfaceClient): () => void {
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <SurfaceConfigProvider scheme="light" button={{ autoInsertSpace: false }}>
      <LocalInferenceSettings client={client} />
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}
