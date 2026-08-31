import { TEAM_BUILTIN_PLUGIN } from '@topos/plugin-team/node';
import { GENUI_BUILTIN_PLUGIN } from '@topos/plugin-genui';
import { SUBAGENT_BUILTIN_PLUGIN } from '@topos/plugin-subagent';
import { WORKFLOW_BUILTIN_PLUGIN } from '@topos/plugin-workflow/node';
import { MEMORY_BUILTIN_PLUGIN } from '@topos/plugin-memory/node';
import { WORK_BUILTIN_PLUGIN } from '@topos/plugin-work';
import { APP_THEME_BUILTIN_PLUGIN } from '@topos/plugin-app-theme';
import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { AUTOMATION_BUILTIN_PLUGIN } from '@topos/plugin-automation/node';
import { ARTIFACT_BUILTIN_PLUGIN } from '@topos/plugin-artifact';
import { SKILL_BUILTIN_PLUGIN } from '@topos/plugin-skill';
import { MCP_BUILTIN_PLUGIN } from '@topos/plugin-mcp';
import { CONTEXT_BUILTIN_PLUGIN } from '@topos/plugin-context';
import { WIKI_BUILTIN_PLUGIN } from '@topos/plugin-wiki';
import { IMAGE_UNDERSTANDING_BUILTIN_PLUGIN } from '@topos/plugin-image-understanding';
import { IMAGE_GENERATION_BUILTIN_PLUGIN } from '@topos/plugin-image-generation';

/**
 * 随发行版提供的官方插件唯一聚合目录。
 *
 * 每个插件只有完成独立纵向迁移后，才有资格在这里登记。组合根只消费这一份目录，
 * 不再分别维护插件名单。用户安装的运行时插件仍走磁盘发现与授信，不进入编译期目录。
 */
export const BUILTIN_PLUGIN_MODULES: readonly KernelPluginDefinition<KernelPluginRegistry>[] =
  Object.freeze([
    GENUI_BUILTIN_PLUGIN,
    WORK_BUILTIN_PLUGIN,
    WORKFLOW_BUILTIN_PLUGIN,
    APP_THEME_BUILTIN_PLUGIN,
    MEMORY_BUILTIN_PLUGIN,
    ARTIFACT_BUILTIN_PLUGIN,
    SKILL_BUILTIN_PLUGIN,
    MCP_BUILTIN_PLUGIN,
    AUTOMATION_BUILTIN_PLUGIN,
    CONTEXT_BUILTIN_PLUGIN,
    IMAGE_UNDERSTANDING_BUILTIN_PLUGIN,
    IMAGE_GENERATION_BUILTIN_PLUGIN,
    WIKI_BUILTIN_PLUGIN,
    SUBAGENT_BUILTIN_PLUGIN,
    TEAM_BUILTIN_PLUGIN,
  ]);
