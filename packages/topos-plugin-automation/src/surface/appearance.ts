import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

/** 平台当前的明暗档。读不到时按已有独立页面约定回退亮色。 */
export async function surfaceSchemeOf(
  client: Pick<PluginSurfaceClient, 'call'>,
): Promise<'light' | 'dark'> {
  try {
    const value = (await client.call('appearance.tokens')) as {
      readonly appearance?: { readonly scheme?: unknown };
    } | null;
    return value?.appearance?.scheme === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/** 让独立 iframe 的背景 token 与原生控件按同一明暗档绘制。 */
export function paintSurfaceScheme(root: HTMLElement, scheme: 'light' | 'dark'): void {
  root.dataset['scheme'] = scheme;
  root.style.colorScheme = scheme;
}
