/**
 * 工具面出口上的三步：最终化、运行上限裁剪、审批闸门。
 *
 * 平台循环（`agent.ts`）与不带模型的工具运行时（`tool-runtime.ts`）用的是**同一份**：
 * 两处各写一遍，筛选与闸门选项迟早漂移，而漂移的那一侧就是绕过审批的那一侧。
 */
import { createApprovalGate } from '../security/index.js';
import type {
  ApprovalGate,
  ApprovalPolicyRuntime,
  BoundaryGuard,
  PermissionResponder,
  UnattendedPreapproval,
} from '../security/index.js';
import type { Tool } from '../tools/index.js';

import type { RunContext } from './run.js';
import type { ToolSuite } from './tools.js';

export type ToolFinalizer = (tools: readonly Tool[]) => readonly Tool[];

/** 闸门要从装配配置里读的那几格；`AgentConfig` 在结构上满足它。 */
export interface ApprovalGateConfig {
  readonly boundary?: BoundaryGuard | undefined;
  readonly boundaryForTools?: ((tools: readonly Tool[]) => BoundaryGuard) | undefined;
  readonly permission?: PermissionResponder | undefined;
  readonly approvalPolicy?: ApprovalPolicyRuntime | undefined;
  readonly approvalTimeoutMs?: number | undefined;
  readonly preapproval?: UnattendedPreapproval | undefined;
}

/** 单次调用给闸门追加的两格；平台循环不给。 */
export interface ApprovalGateScope {
  /** 与运行的中止信号合并：任一中止，等着的审批即以取消结算并撤回。 */
  readonly signal?: AbortSignal | undefined;
  /** 放行落定后的复核（见 `ApprovalGateOptions.revalidate`）。 */
  readonly revalidate?: (() => boolean) | undefined;
}

export function approvalGateOf(
  run: RunContext,
  config: ApprovalGateConfig,
  tools: readonly Tool[],
  scope: ApprovalGateScope = {},
): ApprovalGate {
  const boundary = config.boundaryForTools?.(tools) ?? config.boundary;
  return createApprovalGate({
    signal: scope.signal === undefined ? run.signal : AbortSignal.any([run.signal, scope.signal]),
    ...(scope.revalidate === undefined ? {} : { revalidate: scope.revalidate }),
    ...(boundary === undefined ? {} : { guard: boundary }),
    ...(config.permission === undefined ? {} : { permission: config.permission }),
    ...(config.approvalPolicy === undefined ? {} : { policy: config.approvalPolicy }),
    ...(config.approvalTimeoutMs === undefined ? {} : { timeoutMs: config.approvalTimeoutMs }),
    /*
     * **无人值守时的预先批准。** 越界类别那条，闸门只**携带**它、不使用它——`authorize()`
     * 仍然原样产生 `unavailable` / `no-channel` 并归档（四态一个都没退化），处置发生在
     * `loop/pipeline.ts` 那个强制点上。例外是 `networkAccess` 那一格：闸门把它交给审批策略，
     * 放行来源记 `task-preapproval`（openspec「按任务放开只读网络取用」design §1.5）。
     *
     * 走闸门而不是另开一条平行传递路径：闸门本来就是从组合根一路传到管线的那个对象。
     * 缺省即"这一场没有预先批准"，与今天（无人可问就停住）的行为一字不差。
     */
    ...(config.preapproval === undefined ? {} : { preapproval: config.preapproval }),
  });
}

export function finalizeAgentTools(
  tools: readonly Tool[],
  finalizers: readonly ToolFinalizer[],
): readonly Tool[] {
  const finalized = finalizers.reduce<readonly Tool[]>((current, finish) => finish(current), tools);
  const seen = new Set<string>();
  for (const tool of finalized) {
    if (seen.has(tool.name)) {
      throw new Error(`DUPLICATE_TOOL_NAME：最终工具表中重复注册 ${tool.name}`);
    }
    seen.add(tool.name);
  }
  return Object.freeze([...finalized]);
}

/** 在最终工具出口取交集；白名单补全与延迟加载均不能扩充本次运行的上限。 */
export function availableScoped(suite: ToolSuite, names: readonly string[] | undefined): ToolSuite {
  if (names === undefined) {
    return suite;
  }
  return Object.freeze({
    ...suite,
    tools: Object.freeze(suite.tools.filter((tool) => names.includes(tool.name))),
  });
}
