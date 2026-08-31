import {
  imageDescriberFor,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
} from '@topos/core';

import {
  IMAGE_UNDERSTANDING_CONFIG_KEY,
  IMAGE_UNDERSTANDING_MODEL_SLOT,
  imageUnderstandingToolExtension,
} from './runtime.js';

/** 模型槽、配置与工具由同一份定义拥有；未绑定模型时不装工具。 */
export const IMAGE_UNDERSTANDING_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: '@topos/plugin-image-understanding',
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['image_describe'],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [],
      commands: [],
      capabilities: ['image-understanding'],
      runtime: ['image-understanding.runtime'],
    },
  },
  activate(registry): void {
    registry.addCapability({
      id: 'image-understanding',
      label: '图像理解',
      description: '读取图片内容并生成文字描述。',
      requires: [],
      models: [IMAGE_UNDERSTANDING_MODEL_SLOT],
    });
    registry.addRuntimeContext({
      id: 'image-understanding.runtime',
      async contribute({ run, services }) {
        const profiles = await services.modelProfiles?.();
        if (profiles === undefined) {
          return {};
        }
        const describe = imageDescriberFor(profiles, IMAGE_UNDERSTANDING_MODEL_SLOT.key, {
          signal: run.signal,
          ...(services.fetch === undefined ? {} : { fetchImpl: services.fetch }),
        });
        return describe === undefined
          ? {}
          : {
              extensions: { [IMAGE_UNDERSTANDING_CONFIG_KEY]: { port: { describe } } },
              toolExtensions: [imageUnderstandingToolExtension()],
            };
      },
    });
  },
};
