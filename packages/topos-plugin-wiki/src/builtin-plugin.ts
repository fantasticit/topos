import {
  boundModelProfile,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
} from '@topos/core';

import { WIKI_COMMANDS } from './commands.js';
import { wikiPromptDir, wikiPromptFlags } from './prompts.js';
import { WIKI_TOOL_NAMES, wikiToolExtension } from './tools.js';
import { WIKI_NAMESPACE, WIKI_PLUGIN_ID } from './types.js';

/** 图像理解是可选协作能力，不是知识库运行所需的硬依赖。 */
export const WIKI_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: WIKI_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: WIKI_TOOL_NAMES,
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_wiki.main', order: 54, when: 'wiki' }],
      commands: ['wiki'],
      capabilities: ['wiki'],
      runtime: ['wiki.runtime'],
    },
  },
  activate(registry): void {
    registry.addCapability({
      id: 'wiki',
      label: '知识库',
      description: '收录资料并维护工作区知识库。',
      requires: [],
    });
    registry.addPromptDirectory(wikiPromptDir());
    for (const command of WIKI_COMMANDS) {
      registry.addSlashCommand(command);
    }
    registry.addRuntimeContext({
      id: 'wiki.runtime',
      async contribute({ services }) {
        const profiles = await services.modelProfiles?.();
        const imageUnderstanding =
          services.capabilityEnabled?.('image-understanding') === true &&
          profiles !== undefined &&
          boundModelProfile(profiles, 'topos.image-understanding') !== undefined;
        const extensions = { [WIKI_NAMESPACE]: { imageUnderstanding } };
        return {
          extensions,
          toolExtensions: [wikiToolExtension()],
          promptFlags: wikiPromptFlags({ extensions }),
        };
      },
    });
  },
};
