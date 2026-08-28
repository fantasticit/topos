import type { WorkspaceContext } from '@topos/core';
import {
  createEmbeddingVectorCache,
  type EmbeddingProvider,
  type EmbeddingVectorCache,
  type MemoryConfig,
} from '@topos/plugin-memory';

/** 一份桌面宿主进程持有自己的缓存池，跨轮次复用但绝不跨进程串数据。 */
const cachesByProcess = new WeakMap<object, Map<string, EmbeddingVectorCache>>();

function scopeKeyOf(workspace: WorkspaceContext): string {
  return JSON.stringify([workspace.scope.userId, workspace.scope.workspaceId]);
}

/** 向量是可重建派生缓存；作用域必须同时钉住用户与工作区。 */
export function memoryEmbeddingCacheFor(workspace: WorkspaceContext): EmbeddingVectorCache {
  const runtime = workspace.process;
  const caches = cachesByProcess.get(runtime) ?? new Map<string, EmbeddingVectorCache>();
  cachesByProcess.set(runtime, caches);
  const key = scopeKeyOf(workspace);
  const cached = caches.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const created = createEmbeddingVectorCache();
  caches.set(key, created);
  return created;
}

/** 组合根给记忆配置的向量化片段；端口与同作用域缓存必须同进同出。 */
export function memoryEmbeddingConfigFor(
  workspace: WorkspaceContext,
  embedding: EmbeddingProvider | undefined,
): Pick<MemoryConfig, 'embedding' | 'embeddingCache'> {
  return embedding === undefined
    ? {}
    : { embedding, embeddingCache: memoryEmbeddingCacheFor(workspace) };
}
