import type { WorkspaceContext } from '@topos/core';

import {
  createEmbeddingVectorCache,
  type EmbeddingProvider,
  type EmbeddingVectorCache,
} from './recall.js';

/** 长驻进程最多保留最近使用的四个用户/工作区作用域。 */
export const DEFAULT_MEMORY_EMBEDDING_CACHE_SCOPES = 4;

export interface MemoryEmbeddingCacheConfig {
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
}

export interface MemoryEmbeddingCachePool {
  cacheFor(workspace: WorkspaceContext): EmbeddingVectorCache;
  configFor(
    workspace: WorkspaceContext,
    embedding: EmbeddingProvider | undefined,
  ): MemoryEmbeddingCacheConfig;
}

export interface MemoryEmbeddingCachePoolOptions {
  readonly maxScopesPerProcess?: number | undefined;
}

function scopeKeyOf(workspace: WorkspaceContext): string {
  return JSON.stringify([workspace.scope.userId, workspace.scope.workspaceId]);
}

/**
 * 缓存池的生命周期属于记忆能力，而不是任一组合根。
 *
 * 外层 WeakMap 隔离宿主进程；内层 LRU 同时钉住用户与工作区。淘汰只会令以后重新计算
 * 派生向量，已经递给在途运行的缓存对象仍然有效，不会改变权威记忆或当前请求。
 */
export function createMemoryEmbeddingCachePool(
  options: MemoryEmbeddingCachePoolOptions = {},
): MemoryEmbeddingCachePool {
  const maxScopes = options.maxScopesPerProcess ?? DEFAULT_MEMORY_EMBEDDING_CACHE_SCOPES;
  if (!Number.isInteger(maxScopes) || maxScopes < 1) {
    throw new Error('memory embedding cache maxScopesPerProcess 必须是正整数');
  }
  const cachesByProcess = new WeakMap<object, Map<string, EmbeddingVectorCache>>();

  function cacheFor(workspace: WorkspaceContext): EmbeddingVectorCache {
    const runtime = workspace.process;
    const caches = cachesByProcess.get(runtime) ?? new Map<string, EmbeddingVectorCache>();
    cachesByProcess.set(runtime, caches);
    const key = scopeKeyOf(workspace);
    const cached = caches.get(key);
    if (cached !== undefined) {
      caches.delete(key);
      caches.set(key, cached);
      return cached;
    }
    const created = createEmbeddingVectorCache();
    caches.set(key, created);
    if (caches.size > maxScopes) {
      const oldest = caches.keys().next().value as string | undefined;
      if (oldest !== undefined) {
        caches.delete(oldest);
      }
    }
    return created;
  }

  return {
    cacheFor,
    configFor(workspace, embedding) {
      return embedding === undefined ? {} : { embedding, embeddingCache: cacheFor(workspace) };
    },
  };
}

/** 默认池按插件模块实例持有；CLI 与桌面 Host 各自在自己的进程内获得一份。 */
const defaultPool = createMemoryEmbeddingCachePool();

export function memoryEmbeddingConfigFor(
  workspace: WorkspaceContext,
  embedding: EmbeddingProvider | undefined,
): MemoryEmbeddingCacheConfig {
  return defaultPool.configFor(workspace, embedding);
}
