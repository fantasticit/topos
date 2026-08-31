import type { RunContext, WorkspaceContext } from '@topos/core';
import { createWorkStoreFor } from './runtime.js';
import type { WorkStore } from './types.js';

export const WORK_STORE_SERVICE = '@topos/plugin-work.store';
export const WORK_EXECUTORS_SERVICE = '@topos/plugin-work.executors';

/** 工作区只共享工厂；会话流、发布基线与派发出口仍属于各次运行。 */
export interface WorkspaceWorkStores {
  forRun(run: RunContext): WorkStore;
}

export function createWorkspaceWorkStores(workspace: WorkspaceContext): WorkspaceWorkStores {
  const stores = new WeakMap<RunContext, WorkStore>();
  return {
    forRun(run) {
      if (run.session.workspace !== workspace) {
        throw new Error('工作项存储不能跨工作区使用。');
      }
      const existing = stores.get(run);
      if (existing !== undefined) {
        return existing;
      }
      const created = createWorkStoreFor(run);
      stores.set(run, created);
      return created;
    },
  };
}
