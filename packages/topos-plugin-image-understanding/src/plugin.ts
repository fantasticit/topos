import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { imageUnderstandingToolExtension } from './runtime.js';
import { IMAGE_UNDERSTANDING_TOOL_NAME } from './types.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'tool',
      IMAGE_UNDERSTANDING_TOOL_NAME,
      toolExtensionContribution(imageUnderstandingToolExtension()),
    );
  },
});

export default plugin;
