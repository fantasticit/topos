/*
 * 包根入口只给跨包验收用例用：运行时入口是清单 `runtime.entry` 指向的 `dist/plugin.js`。
 */
export { default as localEnginesPlugin } from './plugin.js';
export type { ProcessLaunch, ProcessSupervisor } from './ports.js';
export type { ExternalTask } from './task-types.js';
export { ExternalManager } from './task-manager.js';
export type { ExternalHostFacade } from './plugin-lifecycle.js';
export { EXTERNAL_LANGUAGE_DIRECTIVE } from './conversation-context.js';
export { readExternalBinding } from './session-binding.js';
export { EXTERNAL_AGENT_PLUGIN_ID } from './session-events.js';
export { createExternalFileLibrary } from './file-library.js';
