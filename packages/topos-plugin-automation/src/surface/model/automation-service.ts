import type { AutomationTaskFields } from './automation-draft.js';
import type { AutomationSnapshot } from './automation-view.js';
/** 定时任务用例需要的能力；与 RPC 方法名、连接和应用路由无关。 */
export interface AutomationService {
  readonly load: () => Promise<AutomationSnapshot>;
  readonly read: (taskId: string) => Promise<AutomationTaskFields>;
  readonly save: (
    taskId: string,
    fields: AutomationTaskFields,
  ) => Promise<AutomationTaskFields | null>;
  readonly remove: (taskId: string) => Promise<void>;
  readonly runNow: (taskId: string) => Promise<string>;
  readonly newTaskId: () => string;
  readonly timeZone: () => string;
}
