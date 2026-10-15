import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import type { SurfaceThemePack } from './model.js';

/** 主题先由当前 surface 的 owner control 持久化，再交给通用外观端口安装并应用。 */
export async function saveAndInstallThemePack(
  client: PluginSurfaceClient,
  pack: SurfaceThemePack,
): Promise<void> {
  await client.callControl('theme.skin.save', pack);
  await client.call('appearance.installThemePack', { pack });
}
