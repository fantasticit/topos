export * from './task-capabilities-api.js';
export { HOST_VERSION } from './version.js';
export * from './system-services-api.js';
export { readTaskTitle } from './task-title.js';
export { readTaskMetadata, renameTask, type TaskMetadata, type TaskRef } from './task-metadata.js';
export { publishTaskSeed, type TaskSeed } from './task-seed.js';
export { taskStatusSnapshot, type TaskStatusSnapshot } from './task-status.js';
export { ToposHost } from './host.js';
export { startListening } from './listen.js';
export { mintToken, tokensEqual } from './token.js';
export { dispatchControl } from './control.js';
/**
 * 后台服务这一层的公开面。
 *
 * `startFromArgv` 是进程入口（`bin/topos-host.mjs` 那一行）；`startDaemon` 是同一件事
 * 去掉信号、stdin 与 `process.exit` 之后的那一半，`topos daemon`（§1）与用例都用它。
 * 两个落点转出去，是因为**读它们的人不是本进程**：`topos daemon status` 要在只知道
 * 数据根的前提下找到心跳文件与排障日志。
 */
export {
  daemonHeartbeatPath,
  daemonLogPath,
  startDaemon,
  startFromArgv,
  type DaemonHandle,
  type DaemonOptions,
} from './main.js';
export { isProcessAlive } from './process-alive.js';
/**
 * 单实例互斥。**转出去的理由与两个落点那一条同源：读它的人不是本进程**——
 * `topos daemon status` 要在只知道数据根的前提下算得出那个锁端口，才说得清
 * 「已经有一个在运行」到底是从哪儿看出来的。
 */
export {
  acquireSingleInstance,
  singleInstanceBusyMessage,
  singleInstancePort,
  type LockHolder,
  type SingleInstanceOutcome,
} from './single-instance.js';
export { acquireLock, readLock, releaseLock } from './session-lock.js';
export { createWriteLockMap, decideWriteLock } from './write-lock.js';
export { createRunBudget, createSubprocessBudget, quotaToolResult } from './budget.js';
export {
  readRestartReadiness,
  registerRestartParticipant,
  prepareRestart,
  type RestartParticipant,
  type RestartReadiness,
} from './restart-readiness.js';
export {
  readTaskPreferenceSnapshot,
  freezeTaskPreferences,
  type TaskPreferenceSnapshot,
} from './task-preferences-snapshot.js';
export { listProfiles, hasSecret, currentTransportParts } from './model-doc.js';
export { modelSourceSnapshot, listModelSources, MANAGED_SOURCE_STATUS } from './model-sources.js';
export { readModelSettings, type ModelGroup, type ModelSettings } from './model-settings.js';
export {
  previewModelGroup,
  type AcceptedModelSelection,
  type ModelGroupPick,
} from './model-groups.js';
export {
  DEFAULT_MAX_CONCURRENT_RUNS,
  DEFAULT_USER_ID,
  SANDBOX_OPTIONS,
  SESSION_PHASES,
  TOKEN_HEADER,
} from './types.js';
export type {
  AgentEnvelope,
  HostSession,
  JsonRpcRequest,
  ListedModelProfile,
  ModelDoc,
  ModelProfile,
  SandboxOption,
  SessionPhase,
} from './types.js';

export { installLocalUpdateTrust } from './update-preparation.js';
export type { ReleaseTrustPolicy, VerifiedRelease } from './release-manifest.js';
export {
  nativeLifecycleOf,
  type NativeLifecycleHandoff,
  type LifecycleKind,
} from './native/lifecycle.js';
export {
  readExecutionResources,
  saveExecutionResources,
  resourcePreset,
} from './native/resource-policy.js';
export { processObservationOf, ProcessObservation } from './native/process-monitor.js';
export { nativeAttentionOf } from './native/attention.js';
export { desktopSummary } from './native/summary.js';
