import { access } from 'node:fs/promises';
import type { DocStore } from '@topos/core';
import type { WorkspaceManager } from '../workspace.js';
import { executionExclusive } from './execution-lock.js';

/**
 * 本插件只执行模型优先的引擎会话：任务一律直接在工作区根执行（`inPlace`，见 `task-directory.ts`），
 * 不建工作树或独立目录，也不需要 Git。因此这里只剩三件事：
 *
 * - `prepare`：不应被调用到（引擎任务不经它取目录）；万一调用即拒绝，不悄悄退回共享目录。
 * - `materialize`：确认执行目录仍在。
 * - `exclusive`：同一任务的执行跨进程串行（跨进程互斥存储）；同一工作区的不同任务可以同时执行。
 */
export function createNodeWorkspaceManager(options: { readonly docs: DocStore }): WorkspaceManager {
  return {
    prepare: () => Promise.reject(new Error('当前会话没有绑定外部执行引擎。')),
    async materialize(directory) {
      await access(directory.cwd);
    },
    exclusive: (taskId, signal, action) =>
      executionExclusive(options.docs, `task:${taskId}`, signal, action),
  };
}
