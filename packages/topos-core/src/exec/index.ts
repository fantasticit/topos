/**
 * `src/exec/` —— 进程级沙箱接缝（design `topos-sandbox`）。
 *
 * 划分：
 *  - `sandbox.ts`   接缝定义：模式词汇表、策略、包装结果、错误；
 *  - `policy.ts`    策略解析：模式优先级与工作区根解析；
 *  - `classify.ts`  两类正交的失败归因；
 *  - `locale.ts`    受限进程的固定语言环境（归因成立的前提）；
 *  - `telemetry.ts` 遥测字段词汇表与统一上报；
 *  - `probe.ts`     功能探针、按主机缓存与探针仲裁的接缝；
 *  - `backends/`    具体后端，**只由组合根装配**。
 *
 * 本桶**不转出后端工厂**：能拿到它就能在组合根之外造接缝，那正是 design §4.1 要禁的事。
 */
export type {
  ConfinedSandboxMode,
  ConfinedArgv,
  CreateSandboxOptions,
  RunnerFailureRule,
  SandboxBackend,
  SandboxEnforcement,
  SandboxErrorCode,
  SandboxExecutionPolicy,
  SandboxHost,
  SandboxMode,
  SandboxPolicy,
  SandboxSeam,
} from './sandbox.js';
export {
  CONFINED_SANDBOX_MODES,
  SANDBOX_ENFORCEMENTS,
  SANDBOX_ERROR_CODES,
  SANDBOX_MODES,
  SandboxError,
  SandboxUnavailableError,
  UNRESTRICTED_SANDBOX_MODE,
  assertConfinedPolicy,
  createSandbox,
  isConfinedMode,
  isSandboxError,
  writableRootsFor,
} from './sandbox.js';

export type {
  ResolveSandboxPolicyInput,
  ResolvedSandboxPolicy,
  SandboxModeSource,
  WritableRootsByMode,
} from './policy.js';
export { SANDBOX_MODE_SOURCES, isUnrestricted, resolveSandboxPolicy } from './policy.js';

export type {
  ClassifierRules,
  ExecutionAttribution,
  ExecutionOutcome,
  ExecutionVerdict,
} from './classify.js';
export { EXECUTION_VERDICTS, classifyExecution } from './classify.js';

export type { SandboxProbeDisposition, SandboxTelemetrySink } from './telemetry.js';
export { SANDBOX_PROBE_DISPOSITIONS, SANDBOX_TELEMETRY_KEYS } from './telemetry.js';

/**
 * 语言环境只转出**事实**（变量表与 `env(1)` 路径），不转出三个拼 argv 的帮手：
 * 它们是后端的实现细节，包外能拿到就意味着包外能自己拼一条「像是受限」的命令行。
 */
export { CONFINED_LOCALE_ENV, POSIX_ENV_EXEC_PATH } from './locale.js';

/*
 * **无人值守运行的可写集合收窄。**
 *
 * 转出它是为了让宿主能把这一档**看得见**（诊断面要答得出"这次为什么写不进 `$HOME`"）。
 * 真正的调用点在 `resolveSandboxPolicy` 里，不是靠调用方记得调——靠自觉的那一刻，
 * 忘了没有任何地方会报错，而 `workspace-write` 在本仓实际放行的是整个 `$HOME`。
 */
export { narrowPolicyForUnattended } from './sandbox.js';
