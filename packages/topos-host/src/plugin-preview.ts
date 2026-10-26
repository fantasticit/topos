/** 插件预览贡献的通用调度器；宿主不识别文件格式或插件身份。 */
import type { PreviewInput, PreviewProvider, ProcessContext } from '@topos/core';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

interface PreviewProviderFactory {
  readonly create: (process: ProcessContext) => PreviewProvider;
}

function selectedProvider(
  registry: PluginContributionRegistry,
  process: ProcessContext,
  mediaType: string,
  name: string,
): PreviewProvider | undefined {
  let failed = false;
  let failure: unknown;
  for (const record of registry.list('preview-provider')) {
    if (registry.generationState(record.plugin) !== 'active') {
      continue;
    }
    try {
      const factory = record.value as PreviewProviderFactory;
      const provider = factory.create(process);
      if (provider.supports(mediaType, name)) {
        return provider;
      }
    } catch (error) {
      // 工厂甚至未造出 supports 时无法断定它与当前文件无关；沿用 core 的 provider-failed 语义。
      failed = true;
      failure = error;
    }
  }
  if (failed) {
    throw failure;
  }
  return undefined;
}

export function createPluginPreviewProvider(
  registry: PluginContributionRegistry,
  processOf: () => ProcessContext,
): PreviewProvider {
  return {
    name: 'plugin-preview@1',
    supports: (mediaType, name = '') =>
      selectedProvider(registry, processOf(), mediaType, name) !== undefined,
    async generate(input: PreviewInput) {
      const provider = selectedProvider(registry, processOf(), input.mediaType, input.name);
      if (provider === undefined) {
        throw new Error('预览提供方已停用。');
      }
      return provider.generate(input);
    },
  };
}
