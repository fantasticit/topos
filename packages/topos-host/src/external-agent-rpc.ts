import { externalScopeFor } from './external-agent-scope.js';
import {
  readExternalBinding,
  readExternalConfig,
  upsertExternalProfile,
  removeExternalProfile,
  type ExternalSessionSelection,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { requiredString, optionalString } from './json-rpc.js';
import { externalDirectoriesFor } from './external-directories.js';

export const EXTERNAL_AGENT_METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.check',
  'external-agent.tasks',
  'external-agent.inspect',
  'external-agent.logs',
  'external-agent.input',
  'external-agent.diff',
  'external-agent.merge',
  'external-agent.cancel',
  'external-agent.binding',
  'external-agent.directories',
] as const;

export function externalSelectionOf(value: unknown): ExternalSessionSelection | undefined {
  if (value === undefined || value === 'topos') {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('执行引擎配置无效。');
  }
  const raw = value as Record<string, unknown>;
  return { agent: requiredString(raw, 'agent'), project: requiredString(raw, 'project') };
}

export async function handleExternalAgent(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'external-agent.directories') {
    return externalDirectoriesFor(host, params);
  }
  if (method === 'external-agent.list') {
    return readExternalConfig(host.process.docs);
  }
  if (method === 'external-agent.upsert') {
    return upsertExternalProfile(host.process.docs, params.profile);
  }
  if (method === 'external-agent.remove') {
    return removeExternalProfile(host.process.docs, requiredString(params, 'id'));
  }
  if (method === 'external-agent.binding') {
    return (
      (await readExternalBinding(
        host.process.docs,
        requiredString(params, 'sessionId'),
        externalScopeFor(
          host,
          requiredString(params, 'sessionId'),
          optionalString(params, 'workspaceId'),
        ),
      )) ?? null
    );
  }
  const runtime = externalRuntimeFor(host);
  await runtime.ready;
  if (method === 'external-agent.check') {
    return runtime.check(requiredString(params, 'id'));
  }
  const owner = requiredString(params, 'sessionId');
  const scope = externalScopeFor(host, owner, optionalString(params, 'workspaceId'));
  if (scope === undefined) {
    throw new Error('请先选择工作区。');
  }
  if (method === 'external-agent.tasks') {
    return runtime.manager.repository.list(owner, scope.workspaceId);
  }
  const id = requiredString(params, 'taskId');
  const task = await runtime.manager.repository.get(id, owner, scope.workspaceId);
  if (method === 'external-agent.inspect') {
    return task;
  }
  if (method === 'external-agent.input') {
    const turn = task.turns?.find((item) => item.id === requiredString(params, 'instructionId'));
    if (!turn) {
      throw new Error('该轮次尚未记录交付内容。');
    }
    return runtime.manager.options.journal.text(turn.input);
  }
  if (method === 'external-agent.logs') {
    const after = typeof params.after === 'number' ? params.after : 0;
    return runtime.manager.options.journal.read(task, after);
  }
  if (method === 'external-agent.cancel') {
    return runtime.manager.cancel(id, owner, scope.workspaceId);
  }
  if (task.status === 'running' || task.status === 'queued') {
    throw new Error('请先停止执行或等待任务完成，再审阅差异。');
  }
  if (method === 'external-agent.diff') {
    return runtime.manager.options.workspace.diff(
      task.directory,
      optionalString(params, 'targetBranch'),
    );
  }
  if (method === 'external-agent.merge') {
    return runtime.manager.merge(
      id,
      owner,
      requiredString(params, 'fingerprint'),
      optionalString(params, 'targetBranch'),
      scope.workspaceId,
    );
  }
  throw new Error('不支持的外部任务操作。');
}
