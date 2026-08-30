import { workflowWorkspaceScaffold } from './scaffold.js';
import type { KernelPluginDefinition, KernelPluginRegistry } from '@topos/core';
import { WORKFLOW_PLUGIN_ID, WORKFLOW_PROMPT_FLAG, workflowToolExtension } from '../plugin.js';
import { WORKFLOW_TOOL_NAMES } from '../tools.js';
import { createNodeWorkflowSource } from './source.js';
import { workflowPromptDir } from './prompts.js';
import { runWorkflowControl } from './control.js';
import { WORKFLOW_CLI_COMMAND } from './cli.js';

export const WORKFLOW_BUILTIN_PLUGIN: KernelPluginDefinition<KernelPluginRegistry> = {
  manifest: {
    id: WORKFLOW_PLUGIN_ID,
    version: '0.0.1',
    entry: 'dist/plugin-entry.js',
    registers: {
      tools: [...WORKFLOW_TOOL_NAMES],
      events: [],
      interceptors: [],
      experts: [],
      ui: ['dist/ui/bundle.js'],
      prompts: [{ id: 'topos_plugin_workflow.main', order: 60, when: WORKFLOW_PROMPT_FLAG }],
      commands: [],
      capabilities: ['workflow'],
      runtime: ['workflow.runtime'],
      control: ['workspace-scaffold', 'list', 'read', 'write'],
      cli: ['workflow'],
    },
  },
  activate(registry) {
    registry.addControlMethod({
      name: 'workspace-scaffold',
      catalog: 'workspace-scaffold',
      run: workflowWorkspaceScaffold,
    });
    registry.addCliCommand(WORKFLOW_CLI_COMMAND);
    for (const name of ['list', 'read', 'write']) {
      registry.addControlMethod({
        name,
        run: (context, params) => runWorkflowControl(context, name, params),
      });
    }
    registry.addCapability({
      id: 'workflow',
      label: '流程模板',
      description: '将可重复执行的流程展开为任务清单。',
      envKey: 'TOPOS_WORKFLOW',
      requires: ['work'],
    });
    registry.addPromptDirectory(workflowPromptDir());
    registry.addRuntimeContext({
      id: 'workflow.runtime',
      contribute({ run }) {
        return {
          toolExtensions: [
            workflowToolExtension({
              source: createNodeWorkflowSource({
                dir: run.session.workspace.scope.paths.workflows,
              }),
            }),
          ],
          promptFlags: { [WORKFLOW_PROMPT_FLAG]: true },
        };
      },
    });
  },
};
