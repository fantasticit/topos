import type { TaskRef } from './history-actions.js';
/** 任务级控制的最小消费端口；提供方拥有控制身份、权限及版本。 */
export interface RuntimeTaskControlPort {
  list(ref: TaskRef): Promise<readonly RuntimeTaskControl[]>;
  set(
    ref: TaskRef,
    input: { id: string; enabled: boolean; expectedRevision: number },
  ): Promise<void>;
}
export interface RuntimeTaskControl {
  id: string;
  title: string;
  enabled: boolean;
  available: boolean;
  revision: number;
  reason?: string;
}
