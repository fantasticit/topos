import type { PluginRegistrar, ToposPluginModule } from '@topos/plugin-node-api';

import { skillPromptDir, skillToolExtension, SKILL_PROMPT_FLAG } from './runtime.js';
import { SKILL_TOOL_NAME } from './tool.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', SKILL_TOOL_NAME, skillToolExtension());
    registrar.register(
      'prompt',
      SKILL_PROMPT_FLAG,
      Object.freeze({ directory: skillPromptDir }),
    );
  },
});

export default plugin;
