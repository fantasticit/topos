export { createNodeProcessSupervisor } from './supervisor.js';
export { resolveProgram as resolveExternalProgram } from './program.js';
export { isExternalProcessAlive } from './process-alive.js';
export { createNodeWorkspaceManager } from './workspace.js';
export type { NodeWorkspaceOptions } from './git.js';
export { openConfiguredMessageBridge } from './message-bridge-config.js';
export {
  createStandaloneExternalRuntime,
  type StandaloneExternalRuntimeOptions,
} from './standalone-runtime.js';
export { createExternalOwnedRuntime, type ExternalOwnedRuntimeOptions } from './host-runtime.js';
// 验收包的终端会话用例直接驱动会话本体；`run` 子命令的参数解析留在插件内部。
export { createExternalCliSession, type ExternalCliRunArgs } from './cli-run.js';
