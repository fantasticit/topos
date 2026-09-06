import { type AutomationSnapshot } from '@/features/automation/model/automation-view.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

/** 取数那一层的形状。**可替换**——用例注入替身，生产里就是下面这一个。 */
export type LoadAutomation = (bridge: HostBridge) => Promise<AutomationSnapshot>;
