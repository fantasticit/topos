/** 长期记忆与候选箱控制面。会话级、运行级记忆不从全局设置页修改。 */
import {
  MEMORY_RECALL_POLICIES,
  MEMORY_ERROR_CODES,
  MEMORY_PROPOSAL_STATUSES,
  PERSISTENT_MEMORY_SCOPES,
  MemoryError,
  createMemoryProposalRepository,
  createMemoryRepository,
  searchMemory,
  type MemoryRecallPolicy,
  type MemoryProposalStatus,
  type MemoryRecord,
  type MemoryRepository,
  type MemoryScope,
  type PersistentMemoryScope,
} from '../index.js';
import { createFileMemoryMutationCoordinator } from './mutation-coordinator.js';

import type { PluginControlContext } from '@topos/core';
import {
  MemoryControlError as HostError,
  failWorkspace,
  optionalString,
  requiredString,
  memoryControlTarget,
  proposalSettings,
  type MemoryControlTarget,
} from './control-adapter.js';

export const MEMORY_METHODS = [
  'list',
  'create',
  'update',
  'remove',
  'history',
  'search',
  'proposals-list',
  'proposals-accept',
  'proposals-reject',
] as const;

function persistentScopeOf(params: Record<string, unknown>): PersistentMemoryScope {
  const scope = requiredString(params, 'scope');
  if (!PERSISTENT_MEMORY_SCOPES.includes(scope as PersistentMemoryScope)) {
    throw new HostError(
      'MEMORY_SCOPE_NOT_PERSISTENT',
      '此页面仅管理用户级与工作区级长期记忆。请将适用范围改为 user 或 workspace 后重试。',
      { rpcCode: -32602 },
    );
  }
  return scope as PersistentMemoryScope;
}

function positiveInteger(params: Record<string, unknown>, field: string): number | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new HostError('INVALID_PARAMS', `${field} 必须是正整数。`, { rpcCode: -32602 });
  }
  return value;
}

function recallOf(params: Record<string, unknown>): MemoryRecallPolicy | undefined {
  const value = params.recall;
  if (value === undefined) {
    return undefined;
  }
  if (!MEMORY_RECALL_POLICIES.includes(value as MemoryRecallPolicy)) {
    throw new HostError('INVALID_PARAMS', 'recall 只能是 always 或 relevant。', {
      rpcCode: -32602,
    });
  }
  return value as MemoryRecallPolicy;
}

function proposalStatusOf(params: Record<string, unknown>): MemoryProposalStatus | undefined {
  const value = params.status;
  if (value === undefined) {
    return undefined;
  }
  if (!MEMORY_PROPOSAL_STATUSES.includes(value as MemoryProposalStatus)) {
    throw new HostError('INVALID_PARAMS', 'status 不是有效的记忆候选状态。', {
      rpcCode: -32602,
    });
  }
  return value as MemoryProposalStatus;
}

function tagsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
    throw new HostError(
      'INVALID_PARAMS',
      '记忆标签格式无法识别。每个标签必须是非空文本，请检查后重试。',
      { rpcCode: -32602 },
    );
  }
  return (value as string[]).map((tag) => tag.trim());
}

async function repositoryFor(
  host: MemoryControlTarget,
  workspaceId: string | undefined,
  requiresWorkspace = false,
): Promise<MemoryRepository> {
  const target = workspaceId ?? host.selectedWorkspaceId ?? undefined;
  if (requiresWorkspace && target === undefined) {
    failWorkspace();
  }
  const userMemoryDir = host.process.layout.user(host.userId).memoryDir;
  const workspace = target === undefined ? undefined : await host.workspaceOf(target);
  const coordinator = createFileMemoryMutationCoordinator({ root: host.process.home });
  return createMemoryRepository({
    docs: host.process.docs,
    userMemoryDir,
    ...(target === undefined ? {} : { workspaceId: target }),
    ...(workspace === undefined ? {} : { workspaceMemoryDir: workspace.scope.paths.memory }),
    coordinator,
  });
}

async function proposalRepository(host: MemoryControlTarget, workspaceId: string | undefined) {
  const target = workspaceId ?? host.selectedWorkspaceId ?? failWorkspace();
  const workspace = await host.workspaceOf(target);
  return createMemoryProposalRepository({
    docs: host.process.docs,
    repository: await repositoryFor(host, target),
    dir: `${workspace.scope.paths.memory}/proposals`,
    coordinator: createFileMemoryMutationCoordinator({ root: host.process.home }),
  });
}

function asHostError(error: unknown): never {
  const candidate = error as { readonly code?: unknown; readonly message?: unknown };
  const memoryError =
    error instanceof MemoryError ||
    (typeof error === 'object' &&
      error !== null &&
      MEMORY_ERROR_CODES.includes(candidate.code as never));
  if (memoryError) {
    const code = (error as MemoryError).code;
    let hostCode = 'MEMORY_OPERATION_FAILED';
    if (code === 'revision-conflict') {
      hostCode = 'MEMORY_REVISION_CONFLICT';
    } else if (code === 'write-conflict') {
      hostCode = 'MEMORY_WRITE_CONFLICT';
    }
    throw new HostError(hostCode, (error as Error).message, { rpcCode: -32602 });
  }
  throw error;
}

async function updateMemory(
  repository: MemoryRepository,
  scope: MemoryScope,
  params: Record<string, unknown>,
): Promise<MemoryRecord> {
  const id = requiredString(params, 'id');
  const current =
    repository.get === undefined
      ? (await repository.list(scope)).find((record) => record.id === id)
      : await repository.get(scope, id);
  if (current === undefined) {
    throw new HostError('MEMORY_NOT_FOUND', '这条记忆已不存在。请刷新列表后重新选择。', {
      rpcCode: -32602,
    });
  }
  const recall = recallOf(params);
  const expectedRevision = positiveInteger(params, 'expectedRevision');
  if (expectedRevision === undefined) {
    throw new HostError('INVALID_PARAMS', 'expectedRevision 是必填项。', { rpcCode: -32602 });
  }
  const updated = await repository.update(scope, id, {
    expectedRevision,
    ...(params.text === undefined ? {} : { text: requiredString(params, 'text') }),
    ...(recall === undefined ? {} : { recall }),
    ...(params.tags === undefined ? {} : { tags: tagsOf(params.tags) ?? [] }),
    source: 'user',
  });
  if (updated === null) {
    throw new HostError('MEMORY_NOT_FOUND', '这条记忆已不存在。请刷新列表后重新选择。', {
      rpcCode: -32602,
    });
  }
  return updated;
}

async function scanMemory(repository: MemoryRepository, scope: MemoryScope, workspaceId?: string) {
  return repository.scan === undefined
    ? { records: await repository.list(scope, workspaceId), problems: [] }
    : repository.scan(scope, workspaceId);
}

async function handleMemory(
  host: MemoryControlTarget,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspaceId = optionalString(params, 'workspaceId');
  try {
    if (method.startsWith('proposals-')) {
      const proposals = await proposalRepository(host, workspaceId);
      if (method === 'proposals-list') {
        return await proposals.scan(proposalStatusOf(params));
      }
      const id = requiredString(params, 'id');
      return method === 'proposals-accept'
        ? await proposals.accept(id)
        : await proposals.reject(id);
    }
    const scope = persistentScopeOf(params);
    const repository = await repositoryFor(host, workspaceId, scope === 'workspace');
    if (method === 'list') {
      const scan = await scanMemory(repository, scope, workspaceId);
      return params.includeProblems === true ? scan : scan.records;
    }
    if (method === 'create') {
      return await repository.create({
        scope,
        recall: recallOf(params) ?? 'relevant',
        text: requiredString(params, 'text'),
        tags: tagsOf(params.tags) ?? [],
        source: 'user',
      });
    }
    if (method === 'update') {
      return await updateMemory(repository, scope, params);
    }
    if (method === 'search') {
      const query = requiredString(params, 'query');
      const scan = await scanMemory(repository, scope, workspaceId);
      const records = searchMemory(scan.records, {
        text: query,
        limit: positiveInteger(params, 'limit'),
      }).hits.map((hit) => hit.record);
      return params.includeProblems === true ? { records, problems: scan.problems } : records;
    }
    const id = requiredString(params, 'id');
    if (method === 'remove') {
      const revision = positiveInteger(params, 'expectedRevision');
      if (revision === undefined) {
        throw new HostError('INVALID_PARAMS', 'expectedRevision 是必填项。', { rpcCode: -32602 });
      }
      return { removed: await repository.remove(scope, id, revision, workspaceId) };
    }
    if (method === 'history') {
      return repository.historyScan === undefined
        ? { revisions: await repository.history(scope, id), problems: [] }
        : await repository.historyScan(scope, id);
    }
    throw new HostError('METHOD_NOT_FOUND', `不支持的记忆方法：${method}。`, { rpcCode: -32601 });
  } catch (error) {
    return asHostError(error);
  }
}

export async function runMemoryControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  if (method === 'proposal-settings' || method === 'set-proposal-settings') {
    return proposalSettings(context, method, params);
  }
  return handleMemory(memoryControlTarget(context), method, params);
}
