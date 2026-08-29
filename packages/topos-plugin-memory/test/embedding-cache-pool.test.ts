import { describe, expect, it } from 'vitest';

import type { WorkspaceContext } from '@topos/core';

import {
  createMemoryEmbeddingCachePool,
  memoryEmbeddingConfigFor,
} from '@/embedding-cache-pool.js';

function workspaceOf(process: object, userId: string, workspaceId: string): WorkspaceContext {
  return {
    process,
    scope: { userId, workspaceId },
  } as unknown as WorkspaceContext;
}

describe('记忆向量缓存池', () => {
  it('默认池在同一进程内按用户与工作区复用，且不越过任一边界', () => {
    const embedding = { id: 'embedding-a', embed: async () => [] };
    const cacheFor = (workspace: WorkspaceContext) =>
      memoryEmbeddingConfigFor(workspace, embedding).embeddingCache;
    const process = {};
    const same = workspaceOf(process, 'user-a', 'workspace-a');
    const anotherWorkspace = workspaceOf(process, 'user-a', 'workspace-b');
    const anotherUser = workspaceOf(process, 'user-b', 'workspace-a');
    const anotherProcess = workspaceOf({}, 'user-a', 'workspace-a');

    expect(cacheFor(same)).toBe(cacheFor(same));
    expect(cacheFor(same)).not.toBe(cacheFor(anotherWorkspace));
    expect(cacheFor(same)).not.toBe(cacheFor(anotherUser));
    expect(cacheFor(same)).not.toBe(cacheFor(anotherProcess));
  });

  it('每个进程只保留最近使用的作用域缓存', () => {
    const pool = createMemoryEmbeddingCachePool({ maxScopesPerProcess: 2 });
    const process = {};
    const first = workspaceOf(process, 'user-a', 'workspace-a');
    const second = workspaceOf(process, 'user-a', 'workspace-b');
    const third = workspaceOf(process, 'user-a', 'workspace-c');
    const firstCache = pool.cacheFor(first);
    const secondCache = pool.cacheFor(second);

    expect(pool.cacheFor(first)).toBe(firstCache);
    pool.cacheFor(third);

    expect(pool.cacheFor(first)).toBe(firstCache);
    expect(pool.cacheFor(second)).not.toBe(secondCache);
  });

  it('只在配置向量端口时把端口与同作用域缓存一起递入运行时', () => {
    const workspace = workspaceOf({}, 'user-a', 'workspace-a');
    const embedding = { id: 'embedding-a', embed: async () => [] };

    expect(memoryEmbeddingConfigFor(workspace, undefined)).toEqual({});
    const first = memoryEmbeddingConfigFor(workspace, embedding);
    expect(first.embedding).toBe(embedding);
    expect(first.embeddingCache).toBe(
      memoryEmbeddingConfigFor(workspace, embedding).embeddingCache,
    );
  });
});
