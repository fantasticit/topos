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
export {
  createExternalOwnedRuntime,
  type ExternalOwnedRuntimeOptions,
  type ExternalRuntimeHostOptions,
} from './host-runtime.js';
// 验收包的终端会话用例直接驱动会话本体；`run` 子命令的参数解析留在插件内部。
export { createExternalCliSession, type ExternalCliRunArgs } from './cli-run.js';
// 任务文件认领（读字节、判授权范围）与预览提示的稳定码：跨插件验收用例要直接驱动它们。
export { publishExternalFile } from './output-files.js';
export { EXTERNAL_FILE_NOTICE_CODE } from './file-notice.js';
// 会话输入认领（U19）：交付文本准备（插件输入转换 + 文件引用副本），跨插件验收用例要直接驱动它。
export {
  prepareExternalInputReferences,
  type ExternalInputSnapshot,
} from './session-input/input-references.js';
