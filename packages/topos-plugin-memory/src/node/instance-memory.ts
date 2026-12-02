import { createFileMemoryMutationCoordinator } from './mutation-coordinator.js';
import { createHash } from 'node:crypto';
import type { WorkspaceContext } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { createMemoryRepository, type MemoryMutationCoordinator } from '../repository.js';
import { MemoryError, type MemoryRecord, type MemoryRepository } from '../types.js';
import { memoryLocksDirOf, userMemoryDirOf, workspaceMemoryDirOf } from '../paths.js';

/** 实例身份由调用方声明，owner 必须与平台认证的来源插件一致。 */
export interface MemoryInstanceScope {
  readonly kind: 'instance';
  readonly owner: string;
  readonly instanceId: string;
}
export interface MemoryInstanceBinding {
  readonly scope: MemoryInstanceScope;
  readonly sessionId: string;
}
export const MEMORY_INSTANCE_METHODS = [
  'memory.instances.bind',
  'memory.instances.bound',
  'memory.instances.list',
  'memory.instances.create',
  'memory.instances.update',
  'memory.instances.remove',
  'memory.instances.background.get',
  'memory.instances.background.update',
] as const;
export const MEMORY_INSTANCE_CONFIG_KEY = 'topos.memory.instance';
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const instanceMemoryDirOf = (workspace: WorkspaceContext, scope: MemoryInstanceScope) =>
  `${workspaceMemoryDirOf(workspace.scope.paths)}/instances/${digest(scope)}`;
const rootOf = (workspace: WorkspaceContext) =>
  `${workspaceMemoryDirOf(workspace.scope.paths)}/instances`;
const bindingKey = (workspace: WorkspaceContext, sessionId: string) =>
  `${rootOf(workspace)}/bindings/${digest(sessionId)}.json`;

function scopeOf(value: unknown): MemoryInstanceScope {
  const scope = value as MemoryInstanceScope | undefined;
  if (
    scope?.kind !== 'instance' ||
    typeof scope.owner !== 'string' ||
    !scope.owner ||
    typeof scope.instanceId !== 'string' ||
    !scope.instanceId ||
    scope.instanceId.length > 160
  ) {
    throw new ControlError('INVALID_PARAMS', '实例身份不完整，请重新打开对话后重试。');
  }
  return { kind: 'instance', owner: scope.owner, instanceId: scope.instanceId };
}

/** 模型仍使用既有工具词汇；长期工作区桶被绑定到实例，用户桶仅提供显式用户背景。 */
export function createInstanceMemoryRepository(
  workspace: WorkspaceContext,
  scope: MemoryInstanceScope,
  coordinator?: MemoryMutationCoordinator,
): MemoryRepository {
  const dir = instanceMemoryDirOf(workspace, scope);
  const repository = createMemoryRepository({
    docs: workspace.process.docs,
    workspaceId: workspace.workspaceId,
    userMemoryDir: `${dir}/background`,
    workspaceMemoryDir: `${dir}/memory`,
    coordinator:
      coordinator ??
      createFileMemoryMutationCoordinator({
        root: workspace.process.home,
        locksDir: memoryLocksDirOf(workspace.process.layout.user(workspace.userId)),
      }),
  });
  const background = async (): Promise<MemoryRecord[]> => {
    const raw = await workspace.process.docs.read(
      `${userMemoryDirOf(workspace.process.layout.user(workspace.userId))}/background.json`,
    );
    if (raw === null) {
      return [];
    }
    const value = JSON.parse(raw) as { text: string };
    return value.text
      ? [
          {
            id: 'user-background',
            scope: 'user',
            revision: 1,
            text: value.text,
            recall: 'always',
            tags: [],
            source: 'user',
            createdAt: 0,
            updatedAt: 0,
          },
        ]
      : [];
  };
  const assertWritable = (target: string) => {
    if (target === 'user') {
      throw new MemoryError('scope-forbidden', '用户背景只读，请在用户背景设置中修改。');
    }
  };
  return {
    create: async (input) => {
      assertWritable(input.scope);
      return repository.create(input);
    },
    get: async (target, id, workspaceId) =>
      target === 'user'
        ? ((await background()).find((one) => one.id === id) ?? null)
        : repository.get!(target, id, workspaceId),
    list: (target, workspaceId) =>
      target === 'user' ? background() : repository.list(target, workspaceId),
    scan: async (target, workspaceId) =>
      target === 'user'
        ? { records: await background(), problems: [] }
        : repository.scan!(target, workspaceId),
    update: async (target, id, input) => {
      assertWritable(target);
      return repository.update(target, id, input);
    },
    remove: async (target, id, revision, workspaceId, metadata) => {
      assertWritable(target);
      return repository.remove(target, id, revision, workspaceId, metadata);
    },
    history: (target, id) =>
      target === 'user' ? Promise.resolve([]) : repository.history(target, id),
  };
}

/** 只有 owner 经过认证的持久绑定能让运行切换实例仓储；普通任务返回 undefined。 */
export async function instanceMemoryForSession(workspace: WorkspaceContext, sessionId?: string) {
  if (!sessionId) {
    return undefined;
  }
  const raw = await workspace.process.docs.read(bindingKey(workspace, sessionId));
  if (raw === null) {
    return undefined;
  }
  const binding = JSON.parse(raw) as MemoryInstanceBinding;
  const scope = scopeOf(binding.scope);
  if (binding.sessionId !== sessionId) {
    throw new ControlError('INSTANCE_SCOPE_CONFLICT', '会话归属无法确认，请重新打开对话。');
  }
  const coordinator = createFileMemoryMutationCoordinator({
    root: workspace.process.home,
    locksDir: memoryLocksDirOf(workspace.process.layout.user(workspace.userId)),
  });
  return {
    scope,
    coordinator,
    repository: createInstanceMemoryRepository(workspace, scope, coordinator),
  };
}

/**
 * 只读核对：这条会话是否已绑定到调用方自己的这个实例（运行装配据同一份绑定切换实例仓储）。
 * 绑定到别的实例或没有绑定都答否，不透露别的实例是谁。
 */
async function boundTo(
  workspace: WorkspaceContext,
  sessionId: string,
  scope: MemoryInstanceScope,
): Promise<boolean> {
  const raw = await workspace.process.docs.read(bindingKey(workspace, sessionId));
  if (raw === null) {
    return false;
  }
  const binding = JSON.parse(raw) as MemoryInstanceBinding;
  return binding.sessionId === sessionId && JSON.stringify(binding.scope) === JSON.stringify(scope);
}

const queues = new WeakMap<object, Promise<unknown>>();
async function bind(
  workspace: WorkspaceContext,
  binding: MemoryInstanceBinding,
  signal?: AbortSignal,
) {
  const docs = workspace.process.docs;
  const next = (queues.get(docs) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () =>
      createFileMemoryMutationCoordinator({
        root: workspace.process.home,
        locksDir: memoryLocksDirOf(workspace.process.layout.user(workspace.userId)),
      }).runExclusive(bindingKey(workspace, binding.sessionId), async () => {
        const key = bindingKey(workspace, binding.sessionId);
        const current = await docs.read(key);
        if (current !== null && JSON.stringify(JSON.parse(current)) !== JSON.stringify(binding)) {
          throw new ControlError('INSTANCE_SCOPE_CONFLICT', '此会话已绑定其他实例，不能重新分配。');
        }
        signal?.throwIfAborted();
        await docs.write(key, JSON.stringify(binding));
        return binding;
      }),
    );
  queues.set(
    docs,
    next.catch(() => undefined),
  );
  return next;
}

async function handle(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
) {
  const scope = scopeOf(params.scope);
  if (!context.peerCaller || scope.owner !== context.peerCaller.id) {
    throw new ControlError('INSTANCE_SCOPE_FORBIDDEN', '实例命名空间与调用来源不符，访问已拒绝。');
  }
  const workspaceId = requiredString(params, 'workspaceId');
  if (!context.workspace?.contextOf || context.userId === undefined) {
    throw new ControlError('WORKSPACE_REQUIRED', '请先选择工作区后重试。');
  }
  const workspace = await context.workspace.contextOf(workspaceId);
  if (workspace.userId !== context.userId) {
    throw new ControlError('INSTANCE_SCOPE_FORBIDDEN', '无法访问其他用户的实例。');
  }
  if (method === 'memory.instances.bind') {
    return bind(
      workspace,
      { scope, sessionId: requiredString(params, 'sessionId') },
      context.signal,
    );
  }
  if (method === 'memory.instances.bound') {
    return { bound: await boundTo(workspace, requiredString(params, 'sessionId'), scope) };
  }
  const backgroundKey = `${userMemoryDirOf(workspace.process.layout.user(workspace.userId))}/background.json`;
  if (method === 'memory.instances.background.get') {
    return JSON.parse((await workspace.process.docs.read(backgroundKey)) ?? '{"text":""}');
  }
  if (method === 'memory.instances.background.update') {
    if (typeof params.text !== 'string' || params.text.length > 16384) {
      throw new ControlError('INVALID_PARAMS', '用户背景过长，请缩减后重试。');
    }
    context.signal?.throwIfAborted();
    await workspace.process.docs.write(
      backgroundKey,
      JSON.stringify({ text: params.text, updatedAt: Date.now() }),
    );
    return { saved: true };
  }
  const repository = createInstanceMemoryRepository(workspace, scope);
  if (method === 'memory.instances.list') {
    return repository.list('workspace');
  }
  context.signal?.throwIfAborted();
  if (method === 'memory.instances.create') {
    return repository.create({
      scope: 'workspace',
      text: requiredString(params, 'text'),
      source: 'user',
    });
  }
  const id = requiredString(params, 'id');
  const expectedRevision = Number(params.expectedRevision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new ControlError('INVALID_PARAMS', '请重新读取当前修订后重试。');
  }
  if (method === 'memory.instances.update') {
    return repository.update('workspace', id, {
      expectedRevision,
      text: requiredString(params, 'text'),
      source: 'user',
    });
  }
  if (method === 'memory.instances.remove') {
    return { removed: await repository.remove('workspace', id, expectedRevision) };
  }
  throw new ControlError('METHOD_NOT_FOUND', '此实例操作不可用，请更新后重试。');
}
export const instanceMemoryControl = controlContribution(MEMORY_INSTANCE_METHODS, handle);
