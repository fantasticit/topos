import { pluginExtensionSlotAccessOf, type PluginPlatformHostConfig } from '@topos/plugin-node-api';

/** 由知识库拥有、允许任意图像理解插件贡献的运行级扩展槽。 */
export const WIKI_IMAGE_UNDERSTANDING_SLOT = '@topos/plugin-wiki.image-understanding';

/**
 * 图像理解提供方只回答本轮是否可用。模型槽、端点与协议仍完全属于提供方，
 * 知识库既不读取也不解释它们。
 */
export interface WikiImageUnderstandingProvider {
  isAvailable(config: PluginPlatformHostConfig): boolean;
}

function isProvider(value: unknown): value is WikiImageUnderstandingProvider {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as Readonly<Record<string, unknown>>).isAvailable === 'function'
  );
}

/** 判断本轮是否至少有一个可用的图像理解提供方。 */
export function wikiImageUnderstandingAvailable(config: PluginPlatformHostConfig): boolean {
  return (
    pluginExtensionSlotAccessOf(config)
      ?.consumers(WIKI_IMAGE_UNDERSTANDING_SLOT)
      .some((consumer) => {
        const provider = consumer.value();
        return isProvider(provider) && provider.isAvailable(config);
      }) ?? false
  );
}
