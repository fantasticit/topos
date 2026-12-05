/**
 * 组合根 · 不带模型的工具运行时。
 *
 * 一次运行作用域里「执行工具面上的一件工具」，调用方不是平台循环。它不另写任何一步：
 * 工具面由 `createToolSuite` 装、出口过 `finalizeAgentTools` 与 `availableScoped`，执行交给
 * `dispatchToolCalls`——也就是平台循环执行工具的那一个函数。入参预检、审批闸门、执行前后
 * 拦截点、用审批时冻结的入参执行、执行结果入审计，一步不少。
 *
 * 刻意不做的三件：
 *
 *  - 不装派生运行扩展（`agentExtensions`）：它们贡献的工具依赖循环的装配与收场，没有循环就是坏的；
 *  - 不做专家白名单裁剪与延迟加载：前者是平台循环的专家配置，后者是平台循环省上下文的手段；
 *  - 不发工具帧：这类调用的工具行由调用方自己呈现，这里再发一份就是同一件事出现两次。
 *
 * **闸门每次调用一个**：它带着本次调用的中止信号。跨调用要留住的东西（规则、任务内授权、
 * 两本审计账）都在审批策略对象里，而策略对象整个运行时只有配置给的那一份。
 */
import { defaultToolKind, dispatchToolCalls } from '../loop/index.js';
import type { ToolCallOutcome, ToolKindResolver } from '../loop/index.js';
import type { PermissionRequester } from '../protocol/requests.js';
import { CANCELLED } from '../loop/pipeline.js';
import { NO_CHANNEL } from '../security/approval-verdict.js';
import type { ApprovalGate } from '../security/index.js';
import type { ToolCallRecord } from '../session/index.js';
import type { Tool } from '../tools/index.js';

import { assertActive } from './lifecycle.js';
import type { RunContext } from './run.js';
import {
  approvalGateOf,
  availableScoped,
  finalizeAgentTools,
  type ApprovalGateConfig,
  type ToolFinalizer,
} from './tool-assembly.js';
import { createToolSuite, type ToolSuite, type ToolSuiteConfig } from './tools.js';

export interface ToolRuntimeConfig extends ToolSuiteConfig, ApprovalGateConfig {
  /** 与平台循环同一格：所有工具槽合并后依次执行的最终化器。 */
  readonly toolFinalizers?: readonly ToolFinalizer[] | undefined;
  /** 与平台循环同一格：本次运行的工具上限。 */
  readonly availableToolNames?: readonly string[] | undefined;
  readonly kindOf?: ToolKindResolver | undefined;
  readonly now?: (() => number) | undefined;
}

export interface ToolRuntimeCallOptions {
  /** 调用方撤回这一次调用；与运行的中止信号合并。 */
  readonly signal: AbortSignal;
  /** 发起方身份，原样进审批请求与审计；缺省即没有请求方。 */
  readonly requester?: PermissionRequester | undefined;
  /** 放行落定后、执行之前的复核；不成立即改判取消，工具不执行。 */
  readonly revalidate?: (() => boolean) | undefined;
}

/**
 * 调用方不经运行时就得出的两种结局，工具都不执行：`cancelled` 是调用方已失去调用资格
 * （运行时没装或已关），`no-channel` 是这类调用方此刻无人可问。结果取分发管线与闸门的
 * 同一份，不另写一句——与走链路得到的结局逐字段相同。
 */
export function toolRuntimeRefusal(
  kind: 'cancelled' | 'no-channel',
): Pick<ToolCallOutcome, 'status' | 'result'> {
  return kind === 'cancelled'
    ? { status: 'cancelled', result: CANCELLED }
    : {
        status: 'rejected',
        result: { ok: false, code: 'invalid-input', output: NO_CHANNEL.modelText },
      };
}

export interface ToolRuntime {
  /** 最终工具表：与 `call` 认的是同一张。 */
  readonly tools: readonly Tool[];
  readonly policy: ToolSuite['policy'];
  /** 永不抛错：未知工具、被拒、取消、工具自己抛错都折成结局。 */
  call(call: ToolCallRecord, options: ToolRuntimeCallOptions): Promise<ToolCallOutcome>;
}

/**
 * 把发起方并进每一个审批主体。分发管线不认识发起方，也不必认识：主体上本来就有这一格，
 * 在闸门入口补上即可，管线一行不动。
 */
function requestedBy(gate: ApprovalGate, requester: PermissionRequester | undefined): ApprovalGate {
  if (requester === undefined) {
    return gate;
  }
  return { ...gate, authorize: (subject) => gate.authorize({ ...subject, requester }) };
}

export function createToolRuntime(run: RunContext, config: ToolRuntimeConfig): ToolRuntime {
  assertActive(run, `装配运行 ${run.runId} 的工具运行时`);
  const suite = createToolSuite(run, config);
  const finalized: ToolSuite = Object.freeze({
    ...suite,
    tools: finalizeAgentTools(suite.tools, config.toolFinalizers ?? []),
  });
  const tools = availableScoped(finalized, config.availableToolNames).tools;
  const kindOf = config.kindOf ?? defaultToolKind;

  return Object.freeze({
    tools,
    policy: suite.policy,
    async call(call: ToolCallRecord, options: ToolRuntimeCallOptions): Promise<ToolCallOutcome> {
      const signal = AbortSignal.any([run.signal, options.signal]);
      const [outcome] = await dispatchToolCalls([call], {
        runId: run.runId,
        tools,
        context: suite.context,
        // 与平台循环取同一条总线：宿主与插件挂的执行前后拦截点对这类调用同样生效。
        bus: run.session.workspace.process.registry.events,
        gate: requestedBy(
          approvalGateOf(run, config, tools, {
            signal: options.signal,
            revalidate: options.revalidate,
          }),
          options.requester,
        ),
        signal,
        kindOf,
        ...(config.now === undefined ? {} : { now: config.now }),
      });
      if (outcome === undefined) {
        throw new Error(`工具运行时没有得到调用 ${call.callId} 的结局。`);
      }
      return outcome;
    },
  });
}
