/** Artifact 的 legacy `library.*` 路由；实现与 `plugin.call` 共用插件控制面。 */
import { ARTIFACT_CONTROL_METHODS, artifactControl } from '@topos/plugin-artifact/node';

import type { ToposHost } from './host.js';
import { createPluginPlatformContext } from './plugin-platform-context.js';

export { ARTIFACT_CONTROL_METHODS };

export async function handleLibrary(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  return artifactControl.handle(createPluginPlatformContext(host), method, params);
}
