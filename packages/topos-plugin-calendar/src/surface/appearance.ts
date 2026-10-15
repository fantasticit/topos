import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

/** 独立 React 根复用平台主题，不能依赖宿主的 React Context 跨根传递。 */
export async function calendarThemeOf(client: Pick<PluginSurfaceClient, 'call'>) {
  try {
    const value = (await client.call('appearance.tokens')) as {
      appearance?: { scheme?: unknown; typeSize?: unknown };
    } | null;
    return antdTheme(
      value?.appearance?.scheme === 'dark' ? 'dark' : 'light',
      typeof value?.appearance?.typeSize === 'number' ? value.appearance.typeSize : undefined,
    );
  } catch {
    return antdTheme('light');
  }
}
