import { createRoot } from 'react-dom/client';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { HistoryImportSettings } from './HistoryImportSettings.js';
/** 只挂载本插件设置，扫描和预览仍通过自己的控制契约。 */
export function mountPluginSurface(element: HTMLElement, client: PluginSurfaceClient): () => void {
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <SurfaceConfigProvider scheme="light" button={{ autoInsertSpace: false }}>
      <HistoryImportSettings client={client} />
    </SurfaceConfigProvider>,
  );
  return () => root.unmount();
}
