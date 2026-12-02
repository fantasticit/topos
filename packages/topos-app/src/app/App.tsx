import { useWindowChrome } from '@/platform/desktop/use-window-chrome.js';
import { usePointerModality } from '@/shared/lib/use-pointer-modality.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-message.css';
import '@/shared/theme/antd-modal.css';
import type { AppProps } from './app-props.js';
import { AppWorkspace } from './composition/AppWorkspace.js';
import { useIdlePreload } from './composition/idle-preload.js';
import { SurfaceRetentionProvider } from './routing/surface-retention.js';
import { NavigationGuardProvider } from '@/shared/ui/NavigationGuard.js';
export function App(props: AppProps) {
  useWindowChrome();
  usePointerModality();
  useIdlePreload();
  return (
    <SurfaceRetentionProvider>
      <NavigationGuardProvider>
        <AppWorkspace {...props} />
      </NavigationGuardProvider>
    </SurfaceRetentionProvider>
  );
}
