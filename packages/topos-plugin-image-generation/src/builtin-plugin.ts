import {
  imageGeneratorFor,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
} from '@topos/core';

import {
  IMAGE_GENERATION_CONFIG_KEY,
  IMAGE_GENERATION_MODEL_SLOT,
  imageGenerationToolExtension,
} from './runtime.js';

/** 模型槽、配置与工具由同一份定义拥有；未绑定模型时不装工具。 */
export const IMAGE_GENERATION_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: '@topos/plugin-image-generation',
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['image_generate'],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [],
      commands: [],
      capabilities: ['image-generation'],
      runtime: ['image-generation.runtime'],
    },
  },
  activate(registry): void {
    registry.addCapability({
      id: 'image-generation',
      label: '图像生成',
      description: '根据文字描述生成图片。',
      requires: [],
      models: [IMAGE_GENERATION_MODEL_SLOT],
    });
    registry.addRuntimeContext({
      id: 'image-generation.runtime',
      async contribute({ run, services }) {
        const profiles = await services.modelProfiles?.();
        if (profiles === undefined) {
          return {};
        }
        const generate = imageGeneratorFor(profiles, IMAGE_GENERATION_MODEL_SLOT.key, {
          signal: run.signal,
          ...(services.fetch === undefined ? {} : { fetchImpl: services.fetch }),
        });
        return generate === undefined
          ? {}
          : {
              extensions: { [IMAGE_GENERATION_CONFIG_KEY]: { port: { generate } } },
              toolExtensions: [imageGenerationToolExtension()],
            };
      },
    });
  },
};
