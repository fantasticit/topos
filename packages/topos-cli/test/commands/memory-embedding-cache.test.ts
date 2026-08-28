import { describe, expect, it } from 'vitest';

import type { WorkspaceContext } from '@topos/core';

import {
  memoryEmbeddingCacheFor,
  memoryEmbeddingConfigFor,
} from '@/commands/memory-embedding-cache.js';

function workspaceOf(process: object, userId: string, workspaceId: string): WorkspaceContext {
  return {
    process,
    scope: { userId, workspaceId },
  } as unknown as WorkspaceContext;
}

describe('命令行记忆向量缓存', () => {
  it('同一进程内按用户与工作区复用，且不越过任一边界', () => {
    const process = {};
    const same = workspaceOf(process, 'user-a', 'workspace-a');
    const anotherWorkspace = workspaceOf(process, 'user-a', 'workspace-b');
    const anotherUser = workspaceOf(process, 'user-b', 'workspace-a');
    const anotherProcess = workspaceOf({}, 'user-a', 'workspace-a');

    expect(memoryEmbeddingCacheFor(same)).toBe(memoryEmbeddingCacheFor(same));
    expect(memoryEmbeddingCacheFor(same)).not.toBe(memoryEmbeddingCacheFor(anotherWorkspace));
    expect(memoryEmbeddingCacheFor(same)).not.toBe(memoryEmbeddingCacheFor(anotherUser));
    expect(memoryEmbeddingCacheFor(same)).not.toBe(memoryEmbeddingCacheFor(anotherProcess));
  });

  it('组合根只在配置向量端口时把端口与长生命周期缓存一起递入记忆插件', () => {
    const workspace = workspaceOf({}, 'user-a', 'workspace-a');
    const embedding = { id: 'embedding-a', embed: async () => [] };

    expect(memoryEmbeddingConfigFor(workspace, undefined)).toEqual({});
    expect(memoryEmbeddingConfigFor(workspace, embedding)).toEqual({
      embedding,
      embeddingCache: memoryEmbeddingCacheFor(workspace),
    });
  });
});
