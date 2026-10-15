import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

/** 平台当前的明暗档。读不到就落回亮色——与 App 的缺省一致，界面照常可用。 */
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

/** 把明暗档写到根元素：token 由 `[data-scheme]` 选择，`color-scheme` 跟着走，避免 iframe 被画上不一致的底色。 */
export function paintSurfaceScheme(root: HTMLElement, scheme: 'light' | 'dark'): void {
  root.dataset['scheme'] = scheme;
  root.style.colorScheme = scheme;
}
