import type { AutomationService } from '../model/automation-service.js';
import type { AutomationControlBridge } from './automation-types.js';
import { localTimeZone } from '../model/automation-time.js';
import {
  deleteAutomationTask,
  loadAutomation,
  newAutomationTaskId,
  readAutomationTask,
  runAutomationTask,
  saveAutomationTask,
} from './automation-commands.js';
/** 一份连接对应一份稳定服务，由应用创建并传给功能。 */
export function createAutomationService(
  bridge: AutomationControlBridge | undefined,
): AutomationService | undefined {
  if (bridge === undefined) {
    return undefined;
  }
  return {
    load: () => loadAutomation(bridge),
    read: (taskId) => readAutomationTask(bridge, taskId),
    save: (taskId, fields) => saveAutomationTask(bridge, taskId, fields),
    remove: (taskId) => deleteAutomationTask(bridge, taskId),
    runNow: (taskId) => runAutomationTask(bridge, taskId),
    newTaskId: newAutomationTaskId,
    timeZone: localTimeZone,
  };
}
