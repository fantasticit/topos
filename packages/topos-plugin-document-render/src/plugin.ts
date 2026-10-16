import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { documentRenderRunContribution, documentRenderToolExtension } from './runtime.js';
import { RENDER_DOCUMENT_TOOL_NAME } from './tool.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register(
      'tool',
      RENDER_DOCUMENT_TOOL_NAME,
      toolExtensionContribution(documentRenderToolExtension()),
    );
    registrar.register('run', 'document-render', documentRenderRunContribution());
  },
});

export default plugin;
