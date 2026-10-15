import { type AutomationSnapshot } from '../model/automation-view.js';

/** 定时任务界面唯一需要的传输接缝；独立 surface 不持有应用级 HostBridge。 */
export interface AutomationControlBridge {
  call(method: string, params?: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** 取数那一层的形状。**可替换**——用例注入替身，生产里就是下面这一个。 */
export type LoadAutomation = (bridge: AutomationControlBridge) => Promise<AutomationSnapshot>;
