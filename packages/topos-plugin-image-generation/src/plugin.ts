import {
  ownerBoundModelToolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { IMAGE_GENERATION_MODEL_SLOT, imageGenerationToolExtension } from './runtime.js';
import { IMAGE_GENERATION_TOOL_NAME } from './types.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'tool',
      IMAGE_GENERATION_TOOL_NAME,
      ownerBoundModelToolExtensionContribution(
        IMAGE_GENERATION_MODEL_SLOT.key,
        imageGenerationToolExtension,
      ),
    );
  },
});

export default plugin;
