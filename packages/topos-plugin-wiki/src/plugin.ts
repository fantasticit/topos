import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import { WIKI_SURFACE } from './browser.js';
import { wikiCommandSource } from './commands.js';
import { WIKI_METHODS, wikiControl } from './control.js';
import { wikiPromptDir } from './prompts.js';
import { WIKI_TOOL_NAMES, wikiToolExtension } from './tools.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    const tools = toolExtensionContribution(wikiToolExtension());
    for (const toolId of WIKI_TOOL_NAMES) {
      registrar.register('tool', toolId, tools);
    }
    registrar.register('prompt', 'wiki', wikiPromptDir());
    for (const method of WIKI_METHODS) {
      registrar.register('control', method, wikiControl);
    }
    registrar.register(
      'surface',
      WIKI_SURFACE.id,
      Object.freeze({
        definition: WIKI_SURFACE,
        entry: './surface/entry.js',
        export: 'wikiSurface',
      }),
    );
    registrar.register('app-action', 'wiki', wikiCommandSource());
  },
});

export default plugin;
