import path from 'node:path';
import { isSafePathSegment, type PluginCliWorkspace } from '@topos/core';
import { assetCliCommand } from '@topos/plugin-subagent/node';
import {
  formatWorkflowDiagnostics,
  toWorkflowDiagnostic,
  type WorkflowDiagnostic,
} from '../diagnostics.js';
import { parseWorkflowTemplate } from '../parse.js';
import { WORKFLOW_FILE_NAME } from './source.js';

function workflowSource({ workspace, process }: PluginCliWorkspace) {
  const root = workspace.scope.paths.workflows;
  const names = async (): Promise<readonly string[]> => {
    const found = new Set<string>();
    for (const key of await process.docs.list(root)) {
      const parts = key.replaceAll('\\', '/').split('/');
      const name = parts.at(-2);
      if (parts.at(-1) === WORKFLOW_FILE_NAME && name !== undefined) {
        found.add(name);
      }
    }
    return [...found].sort();
  };
  const read = (name: string): Promise<string | null> =>
    isSafePathSegment(name)
      ? process.docs.read(path.join(root, name, WORKFLOW_FILE_NAME))
      : Promise.resolve(null);
  return {
    names,
    read,
    emptyHint: `这个工作区还没有流程；流程是 ${root}/<名>/${WORKFLOW_FILE_NAME}。`,
    async diagnostics() {
      const found: WorkflowDiagnostic[] = [];
      for (const name of await names()) {
        const body = await read(name);
        if (body === null) {
          continue;
        }
        try {
          parseWorkflowTemplate(body, name);
        } catch (error) {
          found.push(
            toWorkflowDiagnostic({
              error,
              source: path.join(root, name, WORKFLOW_FILE_NAME),
              workflow: name,
            }),
          );
        }
      }
      return formatWorkflowDiagnostics(found);
    },
  };
}

export const WORKFLOW_CLI_COMMAND = assetCliCommand('workflow', '流程', workflowSource);
