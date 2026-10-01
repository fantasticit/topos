import {
  pluginModelBindingAccessOf,
  toolExtensionContribution,
  type PluginPlatformHostConfig,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import {
  WIKI_IMAGE_UNDERSTANDING_SLOT,
  type WikiImageUnderstandingProvider,
} from '@topos/plugin-wiki/image-understanding-slot';

import { IMAGE_UNDERSTANDING_MODEL_SLOT, imageUnderstandingToolExtension } from './runtime.js';
import { IMAGE_UNDERSTANDING_TOOL_NAME } from './types.js';

const wikiImageUnderstandingProvider: WikiImageUnderstandingProvider = Object.freeze({
  isAvailable(config: PluginPlatformHostConfig) {
    return (
      pluginModelBindingAccessOf(config)?.resolve(IMAGE_UNDERSTANDING_MODEL_SLOT.key) !== undefined
    );
  },
});

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'tool',
      IMAGE_UNDERSTANDING_TOOL_NAME,
      toolExtensionContribution(imageUnderstandingToolExtension()),
    );
    registrar.register(
      'consumed-slot',
      WIKI_IMAGE_UNDERSTANDING_SLOT,
      wikiImageUnderstandingProvider,
    );
  },
});

export default plugin;
