import {
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  skillInstallToolExtension,
  skillPromptDir,
  skillToolExtension,
  SKILL_PROMPT_FLAG,
} from './runtime.js';
import { SKILL_INSTALL_TOOL_NAME } from './install-tool.js';
import { SKILL_TOOL_NAME } from './tool.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', SKILL_TOOL_NAME, toolExtensionContribution(skillToolExtension()));
    registrar.register(
      'tool',
      SKILL_INSTALL_TOOL_NAME,
      toolExtensionContribution(skillInstallToolExtension()),
    );
    registrar.register('prompt', SKILL_PROMPT_FLAG, Object.freeze({ directory: skillPromptDir }));
  },
});

export default plugin;
