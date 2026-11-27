import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { surfaceRootOptions } from '@topos/plugin-ui-api';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import {
  SURFACE_BUTTON_CONFIG,
  useSurfaceAntdTheme,
} from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import { VoiceInputSettings } from './VoiceInputSettings.js';
import '@topos/ui/shared/theme/tokens.css';

export function mountPluginSurface(element: HTMLElement, client: PluginSurfaceClient): () => void {
  const root = createRoot(element, surfaceRootOptions());
  root.render(<VoiceRoot client={client} />);
  return () => root.unmount();
}

function VoiceRoot(props: { client: PluginSurfaceClient }) {
  const scheme = useColorScheme();
  const theme = useSurfaceAntdTheme(scheme);
  return (
    <ConfigProvider button={SURFACE_BUTTON_CONFIG} theme={theme} locale={zhCN}>
      <VoiceInputSettings client={props.client} />
    </ConfigProvider>
  );
}
