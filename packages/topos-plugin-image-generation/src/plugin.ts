import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { imageGenerationToolExtension } from './runtime.js';
import { IMAGE_GENERATION_TOOL_NAME } from './types.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', IMAGE_GENERATION_TOOL_NAME, imageGenerationToolExtension());
  },
});

export default plugin;
