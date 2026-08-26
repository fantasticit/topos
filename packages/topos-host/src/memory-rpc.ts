/** 设置页管理长期记忆的控制面。短寿命的会话级与运行级不在这个全局入口里。 */
import {
  PERSISTENT_MEMORY_SCOPES,
  createMemoryStore,
  type FourScopeMemoryStore,
  type MemoryScope,
} from '@topos/plugin-memory';

import { HostError, failWorkspace } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString, requiredString } from './json-rpc.js';

export const MEMORY_METHODS = ['memory.list', 'memory.update'] as const;

function persistentScopeOf(params: Record<string, unknown>): MemoryScope {
  const scope = requiredString(params, 'scope');
  if (!PERSISTENT_MEMORY_SCOPES.includes(scope as MemoryScope)) {
    throw new HostError(
      'MEMORY_SCOPE_NOT_PERSISTENT',
      '此页面仅管理用户级与工作区级长期记忆，无法修改会话或运行期间的临时记忆。' +
        '请将 scope 改为 user 或 workspace 后重试。',
      { rpcCode: -32602 },
    );
  }
  return scope as MemoryScope;
}

async function storeFor(
  host: ToposHost,
  scope: MemoryScope,
  workspaceId: string | undefined,
): Promise<FourScopeMemoryStore> {
  const userMemoryDir = host.process.layout.user(host.userId).memoryDir;
  if (scope === 'user') {
    return createMemoryStore({
      docs: host.process.docs,
      workspaceId: workspaceId ?? host.selectedWorkspaceId ?? host.userId,
      userMemoryDir,
      // 用户级寻址不会读取此目录；仍给一个真实的受管目录，避免造第二套路径规则。
      workspaceMemoryDir: userMemoryDir,
    });
  }
  const target = workspaceId ?? host.selectedWorkspaceId ?? failWorkspace();
  const workspace = await host.workspaceOf(target);
  return createMemoryStore({
    docs: host.process.docs,
    workspaceId: target,
    userMemoryDir,
    workspaceMemoryDir: workspace.scope.paths.memory,
  });
}

function tagsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
    throw new HostError(
      'INVALID_PARAMS',
      '记忆标签格式无法识别，内容未保存。每个标签必须是非空文本；请检查标签后重试。',
      { rpcCode: -32602 },
    );
  }
  const tags = (value as string[]).map((tag) => tag.trim());
  return tags.length === 0 ? undefined : tags;
}

export async function handleMemory(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const scope = persistentScopeOf(params);
  const workspaceId = optionalString(params, 'workspaceId');
  const store = await storeFor(host, scope, workspaceId);
  if (method === 'memory.list') {
    return store.list(scope, workspaceId);
  }
  const id = requiredString(params, 'id');
  const text = requiredString(params, 'text');
  const tags = tagsOf(params.tags);
  const updated = await store.update(
    scope,
    id,
    {
      text,
      ...(tags === undefined ? {} : { tags }),
      source: 'user',
      at: Date.now(),
    },
    workspaceId,
  );
  if (updated === null) {
    throw new HostError(
      'MEMORY_NOT_FOUND',
      '这条记忆已不存在，修改内容未保存。它可能已在其他窗口或文本编辑器中被删除。' +
        '请刷新记忆列表后重新选择。',
      { rpcCode: -32602 },
    );
  }
  return updated;
}
