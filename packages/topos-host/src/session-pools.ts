import { createBackgroundProcesses, type BackgroundProcesses } from '@topos/core';

/** 宿主命令进程按会话保留，正常运行收场和用户停止不销毁它们。 */
export interface BackgroundPool {
  of(sessionId: string): BackgroundProcesses;
  drop(sessionId: string): readonly string[];
  dropAll(): void;
}
export interface SessionPools {
  readonly background: BackgroundPool;
  close(): void;
}
export function dropSessionPools(pools: SessionPools, sessionId: string): void {
  pools.background.drop(sessionId);
}
export function createSessionPools(): SessionPools {
  const background = createBackgroundPool();
  return Object.freeze({ background, close: () => background.dropAll() });
}

function createBackgroundPool(): BackgroundPool {
  const pools = new Map<string, BackgroundProcesses>();
  return Object.freeze({
    of(sessionId: string): BackgroundProcesses {
      const found = pools.get(sessionId);
      if (found !== undefined) {
        return found;
      }
      const made = createBackgroundProcesses();
      pools.set(sessionId, made);
      return made;
    },
    drop(sessionId: string): readonly string[] {
      const killed = pools.get(sessionId)?.killAll() ?? [];
      pools.delete(sessionId);
      return killed;
    },
    dropAll(): void {
      for (const sessionId of [...pools.keys()]) {
        pools.get(sessionId)?.killAll();
      }
      pools.clear();
    },
  });
}
