import path from 'node:path';
import {
  assertSafePathSegment,
  type PluginControlContext,
  type WorkspaceContext,
} from '@topos/core';
import { WORKFLOW_FILE_NAME } from './source.js';

class WorkflowControlError extends Error {
  readonly rpcCode = -32000;
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface WorkspaceFacts {
  readonly selectedWorkspaceId?: string | null;
  openWorkspace(id: string): Promise<WorkspaceContext>;
}

function required(params: Readonly<Record<string, unknown>>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new WorkflowControlError('INVALID_PARAMS', `${key} 必须是非空字符串。`);
  }
  return value;
}

async function workspaceFor(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
): Promise<WorkspaceContext> {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('openWorkspace' in raw) ||
    typeof raw.openWorkspace !== 'function'
  ) {
    throw new WorkflowControlError('PLUGIN_ADAPTER_MISSING', '当前宿主没有提供工作区读取服务。');
  }
  const facts = raw as WorkspaceFacts;
  const id =
    params.workspaceId === undefined ? facts.selectedWorkspaceId : required(params, 'workspaceId');
  if (!id) {
    throw new WorkflowControlError('NO_WORKSPACE', '请先选择工作空间，再管理流程模板。');
  }
  return facts.openWorkspace(id);
}

export async function runWorkflowControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  const workspace = await workspaceFor(context, params);
  const root = workspace.scope.paths.workflows;
  const docs = context.process.docs;
  if (method === 'list') {
    const names = new Set(
      (await docs.list(root))
        .filter((key) => key.endsWith(`/${WORKFLOW_FILE_NAME}`))
        .map((key) => path.posix.basename(path.posix.dirname(key.replaceAll('\\', '/')))),
    );
    return [...names].sort();
  }
  const name = required(params, 'name');
  const key = path.join(root, assertSafePathSegment(name, 'workflow'), WORKFLOW_FILE_NAME);
  if (method === 'read') {
    const body = await docs.read(key);
    if (body === null) {
      throw new WorkflowControlError(
        'ASSET_MISSING',
        `找不到名为 ${name} 的流程，无法打开它的正文。它可能已被删除或改名。请返回列表刷新后重新选择。`,
      );
    }
    return { name, body };
  }
  if (method !== 'write') {
    throw new WorkflowControlError('METHOD_NOT_FOUND', `不支持此流程操作：${method}。`);
  }
  await docs.write(key, required(params, 'body'));
  return { name };
}
