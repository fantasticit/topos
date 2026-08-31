import { skillStatistics } from './statistics.js';
import path from 'node:path';
import {
  USER_SKILLS_DIRNAME,
  type KernelPluginDefinition,
  type KernelPluginRegistry,
  type ToolExtension,
} from '@topos/core';
import { SKILL_CLI_COMMAND } from './cli/index.js';
import { SKILL_CONTROL_METHODS, runSkillControl } from './control.js';
import { createSkillInstallTool } from './install-tool.js';
import { expertSkillContributionsOf } from './package-skills.js';
import { skillsFollowingSummon } from './namespace.js';
import { collectSkillDiagnostic } from './diagnostics.js';
import {
  SKILL_PLUGIN_ID,
  SKILL_CONFIG_KEY,
  skillPromptDir,
  skillPromptFlags,
  skillPromptVars,
  skillSourceFor,
  skillToolExtension,
  workspaceSkillSource,
} from './runtime.js';

export const SKILL_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: SKILL_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: ['Skill', 'skill_install'],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_skill.main', order: 56, when: 'skills' }],
      commands: [],
      capabilities: ['skill'],
      cli: ['skill'],
      control: [...SKILL_CONTROL_METHODS],
      runtime: ['skill.runtime'],
      diagnostics: ['skill.catalog'],
    },
  },
  activate(registry) {
    registry.addCapability({
      id: 'skill',
      label: '技能',
      description: '按需加载做法说明与配套脚本。',
      requires: [],
      pinned: '技能目录与按需加载工具依赖此能力。',
      expertOptionalTools: ['Skill'],
    });
    registry.addPromptDirectory(skillPromptDir());
    registry.addCliCommand(SKILL_CLI_COMMAND);
    registry.addDiagnostic({
      id: 'skill.catalog',
      collect: collectSkillDiagnostic,
      statistics: skillStatistics,
    });
    for (const name of SKILL_CONTROL_METHODS) {
      const catalogs: Readonly<Record<string, string>> = {
        list: 'skills',
        'reserved-command-names': 'reserved-command-names',
      };
      const catalog = catalogs[name];
      registry.addControlMethod({
        name,
        ...(catalog === undefined ? {} : { catalog }),
        run: (context, params) => runSkillControl(context, name, params),
      });
    }
    registry.addRuntimeContext({
      id: 'skill.runtime',
      async contribute({ run, config, services }) {
        const assets = await services.assets?.();
        const source = skillsFollowingSummon(
          workspaceSkillSource(run.session.workspace),
          expertSkillContributionsOf(assets?.packages ?? []),
          assets?.selection?.id,
        );
        const extensions = {
          ...config.extensions,
          [SKILL_CONFIG_KEY]: config.extensions?.[SKILL_CONFIG_KEY] ?? { skills: source },
        };
        const skills = skillSourceFor(run.session.workspace, { extensions });
        const toolExtensions: ToolExtension[] = [skillToolExtension()];
        if (
          config.ask !== undefined &&
          services.configuration?.('environment')?.TOPOS_SKILL_INSTALL !== '0'
        ) {
          const ask = config.ask;
          toolExtensions.push(() => [
            createSkillInstallTool({
              ask,
              skillsDir: path.join(run.session.workspace.process.home, USER_SKILLS_DIRNAME),
              signal: run.signal,
            }),
          ]);
        }
        return {
          extensions: { [SKILL_CONFIG_KEY]: extensions[SKILL_CONFIG_KEY] },
          toolExtensions,
          promptFlags: skillPromptFlags({ extensions }),
          promptVars: skillPromptVars(await skills?.list()),
        };
      },
    });
  },
};
