/** 本插件界面的公开组件与端口（入口文件按需取用）。 */
export { createExternalAgentPort } from './data/port.js';
export { useExternalTasks } from './application/use-external-tasks.js';
export { ExternalAgentCenter } from './ui/ExternalAgentCenter.js';
export { AgentConversationSettings } from './ui/AgentConversationSettings.js';
export { ExternalTasks } from './ui/ExternalTasks.js';
export { ExternalTurnActions } from './ui/ExternalTurnActions.js';
export type { ExternalAgentPort, ExternalSelection, ExternalBinding } from './model/types.js';
