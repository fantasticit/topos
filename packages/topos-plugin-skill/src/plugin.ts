import { proposalRecovery } from './proposal-recovery.js';
import {
  appActionContribution,
  diagnosticContribution,
  expertPackageProjectionContribution,
  promptContribution,
  runContribution,
  toolExtensionContribution,
  type PluginRegistrar,
  type ToposPluginModule,
} from '@topos/plugin-node-api';
import { openWorkspaceContext } from '@topos/core';

import {
  skillInstallToolExtension,
  skillPromptDir,
  skillPromptVars,
  skillToolExtension,
  enabledWorkspaceSkillSource,
  SKILL_CONFIG_KEY,
  SKILL_PROMPT_FLAG,
  workspaceSkillSource,
} from './runtime.js';
import { expertSkillContributionsOf } from './expert-packages.js';
import { namespacedSkillName, skillsFollowingSummon } from './namespace.js';
import { expertSkillDirsOf, skillNameOf } from './expert-package.js';
import { SKILL_INSTALL_TOOL_NAME } from './install-tool.js';
import { SKILL_TOOL_NAME } from './tool.js';
import { skillCliCommand } from './cli-command.js';
import { skillControl, SKILL_CONTROL_METHODS } from './control.js';
import { createPresetSkills } from './assets.js';
import { createUserSkills } from './user-skills.js';
import { skillExternalInput } from './external-input.js';
import { SKILL_SURFACE } from './browser.js';

function registerExpertPackageContributions(registrar: PluginRegistrar): void {
  registrar.register(
    'expert-package-projection',
    'catalog-skills',
    expertPackageProjectionContribution({
      project: ({ manifest }) => ({
        skills: expertSkillDirsOf(manifest).map((dir) =>
          namespacedSkillName(manifest.id, skillNameOf(dir)),
        ),
      }),
    }),
  );
}

const plugin: ToposPluginModule = Object.freeze({
  activate(registrar: PluginRegistrar) {
    registrar.register('lifecycle', 'skill-proposal-recovery', proposalRecovery);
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
      }),
    );
    registrar.register(
      'run',
      'skill-runtime',
      runContribution({
        materialize: async ({ workspace, expertPackages, selectedExpertPackageId }) => {
          const skills = skillsFollowingSummon(
            await enabledWorkspaceSkillSource(workspace),
            expertSkillContributionsOf(expertPackages),
            selectedExpertPackageId,
          );
          return {
            extensions: { [SKILL_CONFIG_KEY]: { skills } },
            promptVars: skillPromptVars(await skills.list()),
            optionalExpertToolNames: [SKILL_TOOL_NAME],
          };
        },
      }),
    );
    registerExpertPackageContributions(registrar);
    registrar.register('input-transform', 'skill-mention', skillExternalInput);
    registrar.register('cli-command', 'skill', skillCliCommand);
    for (const method of SKILL_CONTROL_METHODS) {
      registrar.register('control', method, skillControl);
    }
    registrar.register(
      'surface',
      SKILL_SURFACE.id,
      Object.freeze({
        definition: SKILL_SURFACE,
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
    registrar.register(
      'app-action',
      'skill-command-reservations',
      appActionContribution({
        reservedCommandNames: async ({ workspace }) => workspaceSkillSource(workspace).list(),
        reservedProcessCommandNames: async ({ home }) => {
          const [user, builtin] = await Promise.all([
            createUserSkills({ home }, undefined).list(),
            createPresetSkills().list(),
          ]);
          return [...new Set([...user, ...builtin])];
        },
      }),
    );
    registrar.register(
      'diagnostic',
      'skill-catalog',
      diagnosticContribution({
        probe: async ({ runtime, userId, workspaceId }) => {
          const workspace = await openWorkspaceContext(runtime, {
            userId,
            workspaceId,
            createIfMissing: false,
          });
          try {
            const names = await workspaceSkillSource(workspace).list();
            return {
              title: '技能',
              status: 'ok',
              detail: names.length === 0 ? '工作区里没有技能目录' : `${names.length} 个`,
              metadata: { count: names.length, names: names.join('\n') },
            };
          } finally {
            workspace.dispose();
          }
        },
      }),
    );
  },
});

export default plugin;
