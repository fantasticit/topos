import {
  appActionContribution,
  promptContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';

import {
  skillInstallToolExtension,
  skillPromptDir,
  skillPromptVars,
  skillToolExtension,
  SKILL_PROMPT_FLAG,
  workspaceSkillSource,
} from './runtime.js';
import { SKILL_INSTALL_TOOL_NAME } from './install-tool.js';
import { SKILL_TOOL_NAME } from './tool.js';
import { skillCliCommand } from './cli-command.js';

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('tool', SKILL_TOOL_NAME, toolExtensionContribution(skillToolExtension()));
    registrar.register(
      'tool',
      SKILL_INSTALL_TOOL_NAME,
      toolExtensionContribution(skillInstallToolExtension()),
    );
    registrar.register(
      'prompt',
      SKILL_PROMPT_FLAG,
      promptContribution({
        ...skillPromptDir(),
        vars: async ({ workspace }) =>
          skillPromptVars(await workspaceSkillSource(workspace).list()),
      }),
    );
    registrar.register('cli-command', 'skill', skillCliCommand);
    registrar.register(
      'app-action',
      'skill-command-reservations',
      appActionContribution({
        reservedCommandNames: async ({ workspace }) => workspaceSkillSource(workspace).list(),
      }),
    );
  },
});

export default plugin;
