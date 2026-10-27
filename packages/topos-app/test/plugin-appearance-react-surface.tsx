import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { connectPluginSurface } from '@topos/plugin-ui-api';
import { Button } from 'antd';
import { createRoot } from 'react-dom/client';

declare global {
  interface Window {
    releaseThemeRender?: () => void;
  }
}

void connectPluginSurface('fixture-appearance', { waitForThemeCommit: true }).then(() => {
  document.documentElement.dataset['connected'] = 'true';
  window.releaseThemeRender = () => {
    createRoot(document.getElementById('root')!).render(
      <SurfaceConfigProvider scheme="light">
        <Button data-themed-control>测试控件</Button>
      </SurfaceConfigProvider>,
    );
  };
});
