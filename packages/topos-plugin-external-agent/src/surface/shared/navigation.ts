/** 只打开平台提供的本插件目标；调用方负责展示失败并提供恢复操作。 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export async function openOwnRoute(
  client: Pick<PluginSurfaceClient, 'call'>,
  surfaceId: string,
): Promise<void> {
  const value = await client.call('navigation.targets');
  const targets = (value as { targets?: Record<string, unknown> } | null)?.targets ?? {};
  const handle = targets[surfaceId];
  if (typeof handle !== 'string') {
    throw new Error('设置入口暂不可用，请返回后重试。');
  }
  await client.call('navigation.open', { handle });
}
