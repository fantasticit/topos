import { pluginRunNeedsDocumentRender } from '@topos/plugin-runtime';

import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import type { ToposHost } from './host.js';

/**
 * 宿主该不该为 Office 预览起转换：**最终启用的插件里有人申请了文档渲染平台资源**。
 *
 * 与 run-wiring 交资源、`plugin.list` 填 `needsConfig` 用的是同一个判据——宿主不认识
 * 是哪个插件，用户在「插件」页停用「文档渲染」即不再在预览路径上起本机进程。
 */
export async function documentRenderWanted(host: ToposHost): Promise<boolean> {
  return pluginRunNeedsDocumentRender(host.pluginContributions, await enabledPluginIdsOf(host));
}
