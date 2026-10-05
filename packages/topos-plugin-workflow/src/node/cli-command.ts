import path from 'node:path';

import { isSafePathSegment, openWorkspaceContext } from '@topos/core';
import {
  cliCommandContribution,
  type PluginCliCommandContext,
  type PluginCliCommandContribution,
} from '@topos/plugin-node-api';

import { formatWorkflowDiagnostics, toWorkflowDiagnostic } from '../diagnostics.js';
import { parseWorkflowTemplate } from '../parse.js';
import { WORKFLOW_FILE_NAME, workflowRootOf } from './source.js';

const EXIT_CODES = { OK: 0, USAGE: 2 } as const;

export type WorkflowCommandInput =
  { readonly action: 'list' } | { readonly action: 'show'; readonly name: string };

export type WorkflowCommandParseResult =
  { readonly input: WorkflowCommandInput } | { readonly error: string };

/** 插件自己拥有命令语法；宿主只按顶层命令名路由。 */
export function parseWorkflowCommand(argv: readonly string[]): WorkflowCommandParseResult {
  const action = argv[0];
  if (action === 'list') {
    return argv.length === 1 ? { input: { action: 'list' } } : { error: `未知参数：${argv[1]}` };
  }
  if (action === 'show') {
    const name = argv[1];
    if (name === undefined || name.startsWith('-')) {
      return { error: 'workflow show 需要一个名字' };
    }
    if (!isSafePathSegment(name)) {
      return { error: 'workflow show 的名字不合法' };
    }
    return argv.length === 2
      ? { input: { action: 'show', name } }
      : { error: `未知参数：${argv[2]}` };
  }
  return { error: `workflow 只有 list / show 两个子命令，收到：${action ?? '（空）'}` };
}

interface OpenedWorkflowCommand {
  readonly context: PluginCliCommandContext;
  readonly workflowsDir: string;
  readonly close: () => void;
}

async function openCommand(context: PluginCliCommandContext): Promise<OpenedWorkflowCommand> {
  const workspace = await openWorkspaceContext(context.runtime, {
    userId: context.userId,
    workspaceId: context.workspaceId,
    createIfMissing: true,
  });
  return {
    context,
    workflowsDir: workflowRootOf(workspace.scope.dir),
    close: () => workspace.dispose(),
  };
}

async function workflowNames(opened: OpenedWorkflowCommand): Promise<readonly string[]> {
  const keys = await opened.context.runtime.docs.list(opened.workflowsDir);
  const names = new Set<string>();
  for (const key of keys) {
    const parts = key.replaceAll('\\', '/').split('/');
    const name = parts.at(-2);
    if (parts.at(-1) === WORKFLOW_FILE_NAME && name !== undefined) {
      names.add(name);
    }
  }
  return [...names].sort();
}

async function readWorkflow(opened: OpenedWorkflowCommand, name: string): Promise<string | null> {
  return opened.context.runtime.docs.read(path.join(opened.workflowsDir, name, WORKFLOW_FILE_NAME));
}

function printNames(opened: OpenedWorkflowCommand, names: readonly string[]): void {
  if (names.length === 0) {
    opened.context.io.out(
      `这个工作区还没有流程；流程是 ${opened.workflowsDir}/<名>/${WORKFLOW_FILE_NAME}。`,
    );
    return;
  }
  for (const name of names) {
    opened.context.io.out(name);
  }
}

async function listCommand(opened: OpenedWorkflowCommand): Promise<number> {
  const names = await workflowNames(opened);
  printNames(opened, names);
  const diagnostics = [];
  for (const name of names) {
    const body = await readWorkflow(opened, name);
    if (body === null) {
      continue;
    }
    try {
      parseWorkflowTemplate(body, name);
    } catch (error) {
      diagnostics.push(
        toWorkflowDiagnostic({
          error,
          source: path.join(opened.workflowsDir, name, WORKFLOW_FILE_NAME),
          workflow: name,
        }),
      );
    }
  }
  for (const line of formatWorkflowDiagnostics(diagnostics)) {
    opened.context.io.err(line);
  }
  return EXIT_CODES.OK;
}

async function showCommand(opened: OpenedWorkflowCommand, name: string): Promise<number> {
  const body = await readWorkflow(opened, name);
  if (body !== null) {
    opened.context.io.out(body.replace(/\r?\n$/u, ''));
    return EXIT_CODES.OK;
  }
  const names = await workflowNames(opened);
  opened.context.io.err(
    `没有名为 ${name} 的流程；可选：${names.length === 0 ? '（一个都没有登记）' : names.join(' / ')}。`,
  );
  return EXIT_CODES.USAGE;
}

async function executeWorkflowCommand(context: PluginCliCommandContext): Promise<number> {
  const parsed = parseWorkflowCommand(context.argv);
  if ('error' in parsed) {
    context.io.err(parsed.error);
    return EXIT_CODES.USAGE;
  }
  let opened: OpenedWorkflowCommand | undefined;
  try {
    opened = await openCommand(context);
    return parsed.input.action === 'list'
      ? await listCommand(opened)
      : await showCommand(opened, parsed.input.name);
  } catch (error) {
    context.io.err(error instanceof Error ? error.message : String(error));
    return EXIT_CODES.USAGE;
  } finally {
    opened?.close();
  }
}

/** 由统一 catalog 激活的顶层命令贡献。 */
export const workflowCliCommand: PluginCliCommandContribution = cliCommandContribution({
  execute: executeWorkflowCommand,
});
