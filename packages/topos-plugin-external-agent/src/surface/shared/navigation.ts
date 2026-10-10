/** 跳到本插件自己的页面（平台经 `navigation.targets` 给出的那一份里找；找不到即不跳）。 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export function openOwnRoute(client: Pick<PluginSurfaceClient, 'call'>, surfaceId: string): void {
  void client
    .call('navigation.targets')
    .then((value) => {
      const targets = (value as { targets?: Record<string, unknown> } | null)?.targets ?? {};
      const handle = targets[surfaceId];
      return typeof handle === 'string' ? client.call('navigation.open', { handle }) : undefined;
    })
    .catch(() => undefined);
}
