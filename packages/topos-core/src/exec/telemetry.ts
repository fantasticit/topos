/**
 * 沙箱的**遥测出口**：字段词汇表与统一上报（tasks 7.4）。
 *
 * 三件事实必须在**每一条装配路径**上都可观测，否则运维回答不了最基本的问题：
 *
 *  - **所选后端**与**执行完整性**——「这次为什么是 partial」；
 *  - **探针结论**——「这台机器上 bwrap 是被谁淘汰的」；
 *  - **策略里的事实**（模式、额外可写根数量、会话标识）——「这次为什么是可写的」。
 *
 * 曾经只有探针链带 sink，直接装配的路径一个字段都不发。那不是「少了点观测」，
 * 而是**同一个接缝在不同装配下可观测性完全不同**——出事时先要搞清楚当时走的是哪条
 * 装配路径，才知道日志里为什么什么都没有。因此字段名与取值规则只有这一份定义。
 *
 * 上报**永远不抛**：观测是附加品，遥测后端挂了不该把一次本来能跑的执行也带下水。
 */
import type { ConfinedArgv, SandboxPolicy } from './sandbox.js';

/** 遥测出口。**只接收已成事实的字段**，不参与任何判定。 */
export type SandboxTelemetrySink = (fields: Readonly<Record<string, string | number>>) => void;

/**
 * 后端是怎么选出来的。
 *
 * `unprobed` 是**如实记录**而非降级：直接装配的接缝按顺序取第一个 `supports()` 为真的
 * 后端，没有任何功能探针参与过。把它记成 `passed` 等于声称做过一次并不存在的验证。
 */
export const SANDBOX_PROBE_DISPOSITIONS = [
  'passed',
  'cached',
  'skipped',
  'unprobed',
  'failed',
] as const;
export type SandboxProbeDisposition = (typeof SANDBOX_PROBE_DISPOSITIONS)[number];

/** 字段名。全列在这里，测试据此断言两条装配路径的字段集合一致。 */
export const SANDBOX_TELEMETRY_KEYS = [
  'topos.sandbox.backend',
  'topos.sandbox.enforcement',
  'topos.sandbox.mode',
  'topos.sandbox.probe',
  'topos.sandbox.candidates',
  'topos.sandbox.probe_rejected',
  'topos.sandbox.extra_writable_roots',
  'topos.sandbox.session',
] as const;

export interface SandboxTelemetryInput {
  readonly policy: SandboxPolicy;
  /** 最终选中的包装结果；一个后端都没选出来时为 `undefined`。 */
  readonly confined?: ConfinedArgv | undefined;
  readonly disposition: SandboxProbeDisposition;
  /** 参与本次选择的候选后端 id，按优先级顺序。 */
  readonly candidates: readonly string[];
  /** 被淘汰的候选与原因，形如 `bwrap:not-enforced`。 */
  readonly rejected?: readonly string[] | undefined;
}

/**
 * 拼出一次选择的遥测字段。
 *
 * `extra_writable_roots` 记的是**数量**而不是路径：路径会把工作区布局漏进遥测后端，
 * 而运维需要的只是「这次 read-only 到底是不是真的全盘不可写」——数量足以回答它。
 */
export function sandboxTelemetryFields(
  input: SandboxTelemetryInput,
): Record<string, string | number> {
  return {
    'topos.sandbox.backend': input.confined?.backend ?? 'none',
    'topos.sandbox.enforcement': input.confined?.enforcement ?? 'none',
    'topos.sandbox.mode': input.policy.mode,
    'topos.sandbox.probe': input.disposition,
    'topos.sandbox.candidates': input.candidates.join(','),
    'topos.sandbox.probe_rejected': (input.rejected ?? []).join(','),
    'topos.sandbox.extra_writable_roots': (input.policy.extraWritableRoots ?? []).length,
    // 会话标识只用于**归因**，不参与策略生成（design D2）：一个 id 告诉不了后端
    // 该放行哪个目录，那是 `extraWritableRoots` 的事。
    'topos.sandbox.session': input.policy.sessionId ?? '',
  };
}

export function reportSandboxSelection(
  sink: SandboxTelemetrySink | undefined,
  input: SandboxTelemetryInput,
): void {
  if (sink === undefined) {
    return;
  }
  try {
    sink(sandboxTelemetryFields(input));
  } catch {
    // 观测是附加品：遥测后端挂了不该把一次本来能跑的执行也带下水。
  }
}
