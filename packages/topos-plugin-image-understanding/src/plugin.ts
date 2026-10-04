import {
  pluginModelBindingAccessOf,
  toolExtensionContribution,
  type PluginPlatformHostConfig,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { IMAGE_UNDERSTANDING_MODEL_SLOT, imageUnderstandingToolExtension } from './runtime.js';
import { IMAGE_UNDERSTANDING_TOOL_NAME } from './types.js';

interface ImageUnderstandingAvailabilityProvider {
  readonly isAvailable: (config: PluginPlatformHostConfig) => boolean;
}

function consumedImageUnderstandingSlotOf(registrar: PluginRegistrar): string {
  const declared = registrar.manifest.declares.consumedSlots;
  if (declared.length !== 1) {
    throw new TypeError('图像理解插件必须声明且只能声明一个 consumed slot。');
  }
  const [candidate] = declared;
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    throw new TypeError('图像理解插件的 consumed slot 必须提供非空 id。');
  }
  const id = (candidate as Readonly<Record<string, unknown>>).id;
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TypeError('图像理解插件的 consumed slot 必须提供非空 id。');
  }
  return id;
}

const imageUnderstandingAvailabilityProvider: ImageUnderstandingAvailabilityProvider =
  Object.freeze({
    isAvailable(config: PluginPlatformHostConfig) {
      return (
        pluginModelBindingAccessOf(config)?.resolve(IMAGE_UNDERSTANDING_MODEL_SLOT.key) !==
        undefined
      );
    },
  });

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const consumedSlot = consumedImageUnderstandingSlotOf(registrar);
    registrar.register(
      'tool',
      IMAGE_UNDERSTANDING_TOOL_NAME,
      toolExtensionContribution(imageUnderstandingToolExtension()),
    );
    registrar.register('consumed-slot', consumedSlot, imageUnderstandingAvailabilityProvider);
  },
});

export default plugin;
