/** 插件向宿主贡献预览提供方；具体格式与转换进程均由插件拥有。 */
import type { PreviewProvider, ProcessContext } from '@topos/core';

export interface PluginPreviewProviderContribution {
  readonly create: (process: ProcessContext) => PreviewProvider;
}

export function previewProviderContribution(
  create: PluginPreviewProviderContribution['create'],
): PluginPreviewProviderContribution {
  return Object.freeze({ create });
}
