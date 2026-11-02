import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import {
  memoryLocksDirOf,
  memoryProposalsDirOf,
  userMemoryDirOf,
  workspaceMemoryDirOf,
} from '../paths.js';
import { createMemoryProposalRepository, MEMORY_PROPOSAL_STATUSES } from '../proposals.js';
import { createMemoryRepository } from '../repository.js';
import { searchMemory } from '../search.js';
import {
  MEMORY_ERROR_CODES,
  MEMORY_RECALL_POLICIES,
  PERSISTENT_MEMORY_SCOPES,
  MemoryError,
  type MemoryErrorCode,
  type MemoryProposalStatus,
  type MemoryRecallPolicy,
  type MemoryRecord,
  type MemoryRepository,
  type MemoryScope,
  type PersistentMemoryScope,
} from '../index.js';
import { createFileMemoryMutationCoordinator } from './mutation-coordinator.js';
import { memorySettingsControl } from './settings-control.js';

export const MEMORY_CONTROL_METHODS = [
  'memory.list',
  'memory.create',
  'memory.update',
  'memory.remove',
  'memory.history',
  'memory.search',
  'memory.proposals.list',
  'memory.proposals.accept',
  'memory.proposals.reject',
  'memory.settings.get',
  'memory.settings.update',
] as const;

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, {
      rpcCode: -32602,
    });
  }
  return value;
}

function positiveInteger(params: Record<string, unknown>, field: string): number | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是正整数。`, { rpcCode: -32602 });
  }
  return value;
}

function persistentScopeOf(params: Record<string, unknown>): PersistentMemoryScope {
  const scope = requiredString(params, 'scope');
  if (!PERSISTENT_MEMORY_SCOPES.includes(scope as PersistentMemoryScope)) {
    throw new ControlError(
      'MEMORY_SCOPE_NOT_PERSISTENT',
      '此页面仅管理用户级与工作区级长期记忆。请将适用范围改为 user 或 workspace 后重试。',
      { rpcCode: -32602 },
    );
  }
  return scope as PersistentMemoryScope;
}

function recallOf(params: Record<string, unknown>): MemoryRecallPolicy | undefined {
  const value = params.recall;
  if (value === undefined) {
    return undefined;
  }
  if (!MEMORY_RECALL_POLICIES.includes(value as MemoryRecallPolicy)) {
    throw new ControlError('INVALID_PARAMS', 'recall 只能是 always 或 relevant。', {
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
    throw new ControlError('INVALID_PARAMS', 'status 不是有效的记忆候选状态。', {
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
    throw new ControlError(
      'INVALID_PARAMS',
      '记忆标签格式无法识别。每个标签必须是非空文本，请检查后重试。',
      { rpcCode: -32602 },
    );
  }
  return (value as string[]).map((tag) => tag.trim());
}

function runtimeOf(context: PluginControlContext) {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new ControlError(
      'MEMORY_RUNTIME_UNAVAILABLE',
      '当前宿主未提供记忆所需的持久存储能力，无法完成该操作。',
    );
  }
  return { process: context.runtime, userId: context.userId };
}

function noWorkspace(): never {
  throw new ControlError(
    'NO_WORKSPACE',
    '尚未选择工作区，无法继续。请在左侧的「工作区」中选择一个，或点击该栏右侧的加号新建一个。',
  );
}

async function workspaceContextOf(context: PluginControlContext, workspaceId: string | undefined) {
  if (workspaceId === undefined) {
    return undefined;
  }
  if (context.workspace?.contextOf === undefined) {
    throw new ControlError(
      'MEMORY_WORKSPACE_UNAVAILABLE',
      '当前宿主未提供记忆所需的工作区访问能力，无法完成该操作。',
    );
  }
  return context.workspace.contextOf(workspaceId);
}

async function repositoryFor(
  context: PluginControlContext,
  workspaceId: string | undefined,
  requiresWorkspace = false,
): Promise<MemoryRepository> {
  const { process, userId } = runtimeOf(context);
  const target = workspaceId ?? context.workspaceId;
  if (requiresWorkspace && target === undefined) {
    noWorkspace();
  }
  const workspace = await workspaceContextOf(context, target);
  return createMemoryRepository({
    docs: process.docs,
    userMemoryDir: userMemoryDirOf(process.layout.user(userId)),
    ...(target === undefined ? {} : { workspaceId: target }),
    ...(workspace === undefined
      ? {}
      : { workspaceMemoryDir: workspaceMemoryDirOf(workspace.scope.paths) }),
    coordinator: createFileMemoryMutationCoordinator({
      root: process.home,
      locksDir: memoryLocksDirOf(process.layout.user(userId)),
    }),
  });
}

async function proposalRepositoryFor(
  context: PluginControlContext,
  workspaceId: string | undefined,
) {
  const { process, userId } = runtimeOf(context);
  const target = workspaceId ?? context.workspaceId ?? noWorkspace();
  const workspace = await workspaceContextOf(context, target);
  if (workspace === undefined) {
    noWorkspace();
  }
  const coordinator = createFileMemoryMutationCoordinator({
    root: process.home,
    locksDir: memoryLocksDirOf(process.layout.user(userId)),
  });
  const repository = createMemoryRepository({
    docs: process.docs,
    userMemoryDir: userMemoryDirOf(process.layout.user(userId)),
    workspaceId: target,
    workspaceMemoryDir: workspaceMemoryDirOf(workspace.scope.paths),
    coordinator,
  });
  return createMemoryProposalRepository({
    docs: process.docs,
    repository,
    dir: memoryProposalsDirOf(workspace.scope.paths),
    coordinator,
  });
}

const MEMORY_FAILURE_MESSAGES: Readonly<Record<MemoryErrorCode, string>> = {
  'scope-forbidden': '当前无法访问所选工作区的记忆，请选择对应工作区后重试。',
  'corrupt-record': '记忆数据读取失败或内容不完整，请刷新状态后重试。',
  'invalid-input': '提交的记忆内容无效，请检查内容和标签后重新保存。',
  'revision-conflict': '这条记忆已被更新，请刷新状态后重试。',
  'write-conflict': '其他操作正在更新记忆，请稍后重试。',
  'unsupported-version': '记忆数据与当前应用不兼容，请使用支持该数据格式的应用版本打开。',
};

function asControlError(error: unknown): never {
  const candidate = error as { readonly code?: unknown };
  const isMemoryError =
    error instanceof MemoryError ||
    (typeof error === 'object' &&
      error !== null &&
      MEMORY_ERROR_CODES.includes(candidate.code as never));
  if (!isMemoryError) {
    if (error instanceof ControlError) {
      throw error;
    }
    throw new ControlError('MEMORY_OPERATION_FAILED', '记忆服务未能完成请求，请稍后重试。', {
      cause: error,
    });
  }
  const code = (error as MemoryError).code;
  let controlCode = 'MEMORY_OPERATION_FAILED';
  if (code === 'revision-conflict') {
    controlCode = 'MEMORY_REVISION_CONFLICT';
  } else if (code === 'write-conflict') {
    controlCode = 'MEMORY_WRITE_CONFLICT';
  }
  throw new ControlError(controlCode, MEMORY_FAILURE_MESSAGES[code], {
    cause: error,
    rpcCode: -32602,
  });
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
  if (current === undefined || current === null) {
    throw new ControlError('MEMORY_NOT_FOUND', '这条记忆已不存在。请刷新列表后重新选择。', {
      rpcCode: -32602,
    });
  }
  const expectedRevision = positiveInteger(params, 'expectedRevision');
  if (expectedRevision === undefined) {
    throw new ControlError('INVALID_PARAMS', 'expectedRevision 是必填项。', { rpcCode: -32602 });
  }
  const recall = recallOf(params);
  const updated = await repository.update(scope, id, {
    expectedRevision,
    ...(params.text === undefined ? {} : { text: requiredString(params, 'text') }),
    ...(recall === undefined ? {} : { recall }),
    ...(params.tags === undefined ? {} : { tags: tagsOf(params.tags) ?? [] }),
    source: 'user',
  });
  if (updated === null) {
    throw new ControlError('MEMORY_NOT_FOUND', '这条记忆已不存在。请刷新列表后重新选择。', {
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

async function handleProposal(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const proposals = await proposalRepositoryFor(context, optionalString(params, 'workspaceId'));
  if (method === 'memory.proposals.list') {
    return proposals.scan(proposalStatusOf(params));
  }
  const id = requiredString(params, 'id');
  if (method === 'memory.proposals.accept') {
    return proposals.accept(id);
  }
  if (method === 'memory.proposals.reject') {
    return proposals.reject(id);
  }
  throw new ControlError('METHOD_NOT_FOUND', `不支持的记忆方法：${method}。`, {
    rpcCode: -32601,
  });
}

async function handleRecord(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspaceId = optionalString(params, 'workspaceId');
  const scope = persistentScopeOf(params);
  const repository = await repositoryFor(context, workspaceId, scope === 'workspace');
  if (method === 'memory.list') {
    const scan = await scanMemory(repository, scope, workspaceId);
    return params.includeProblems === true ? scan : scan.records;
  }
  if (method === 'memory.create') {
    return repository.create({
      scope,
      recall: recallOf(params) ?? 'relevant',
      text: requiredString(params, 'text'),
      tags: tagsOf(params.tags) ?? [],
      source: 'user',
    });
  }
  if (method === 'memory.update') {
    return updateMemory(repository, scope, params);
  }
  if (method === 'memory.search') {
    const scan = await scanMemory(repository, scope, workspaceId);
    const records = searchMemory(scan.records, {
      text: requiredString(params, 'query'),
      limit: positiveInteger(params, 'limit'),
    }).hits.map((hit) => hit.record);
    return params.includeProblems === true ? { records, problems: scan.problems } : records;
  }
  const id = requiredString(params, 'id');
  if (method === 'memory.remove') {
    const expectedRevision = positiveInteger(params, 'expectedRevision');
    if (expectedRevision === undefined) {
      throw new ControlError('INVALID_PARAMS', 'expectedRevision 是必填项。', {
        rpcCode: -32602,
      });
    }
    return { removed: await repository.remove(scope, id, expectedRevision, workspaceId) };
  }
  if (method === 'memory.history') {
    return repository.historyScan === undefined
      ? { revisions: await repository.history(scope, id), problems: [] }
      : repository.historyScan(scope, id);
  }
  throw new ControlError('METHOD_NOT_FOUND', `不支持的记忆方法：${method}。`, {
    rpcCode: -32601,
  });
}

async function handleMemoryControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  try {
    if (method === 'memory.settings.get' || method === 'memory.settings.update') {
      runtimeOf(context);
      return await memorySettingsControl(context, method, params);
    }
    return method.startsWith('memory.proposals.')
      ? await handleProposal(context, method, params)
      : await handleRecord(context, method, params);
  } catch (error: unknown) {
    return asControlError(error);
  }
}

export const memoryControl = controlContribution(MEMORY_CONTROL_METHODS, handleMemoryControl);
