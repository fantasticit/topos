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
import { VoiceTranscription } from './VoiceComposerInput.js';
import '@topos/ui/shared/theme/tokens.css';

export function mountPluginSurface(element: HTMLElement, client: PluginSurfaceClient): () => void {
  const root = createRoot(element, surfaceRootOptions());
  root.render(<VoiceRoot client={client} />);
  return () => root.unmount();
}

export function mountVoiceTranscription(
  element: HTMLElement,
  client: PluginSurfaceClient,
): () => void {
  const root = createRoot(element, surfaceRootOptions());
  root.render(<VoiceRoot client={client} transcription />);
  return () => root.unmount();
}

function VoiceRoot(props: { client: PluginSurfaceClient; transcription?: boolean }) {
  const scheme = useColorScheme();
  const theme = useSurfaceAntdTheme(scheme);
  return (
    <ConfigProvider button={SURFACE_BUTTON_CONFIG} theme={theme} locale={zhCN}>
      {props.transcription ? (
        <VoiceTranscription client={props.client} />
      ) : (
        <VoiceInputSettings client={props.client} />
      )}
    </ConfigProvider>
  );
}
