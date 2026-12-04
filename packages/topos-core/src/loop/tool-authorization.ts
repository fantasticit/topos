/**
 * 管线里一次工具调用的审批：从工具的安全声明构造审批主体，交给闸门，再叠上任务预先批准。
 *
 * 从 `pipeline.ts` 拆出，只为单文件行数；调用方仍只有 `pipeline.ts` 的 `attempt`。
 */
import type { ToolEffect } from '../security/approval-policy.js';
import { applyPreapproval } from '../security/approval.js';
import type { ApprovalGate, ApprovalOutcome } from '../security/types.js';
import type { ToolCallRecord } from '../session/types.js';
import { requiresSandboxWriteApproval } from '../tools/security.js';
import type { Tool, ToolContext } from '../tools/types.js';

/** 操作说明（`ToolSecurityDeclaration.actionOf`）的长度上限，按字符（码点）计。 */
export const TOOL_ACTION_MAX_LENGTH = 120;

/** 规整成单行：换行折成空格、去掉首尾空白、截到上限；规整后为空即没有。 */
function actionLineOf(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const line = raw.replace(/[\r\n\p{Zl}\p{Zp}]+/gu, ' ').trim();
  return line === '' ? undefined : Array.from(line).slice(0, TOOL_ACTION_MAX_LENGTH).join('');
}

interface DeclaredFacts {
  readonly effect: ToolEffect | undefined;
  readonly userOnce: boolean;
  readonly action: string | undefined;
}

/**
 * 按入参读工具声明的三个方法。任何一个抛错都原样抛出——调用方把它折成「审批失败、不执行」。
 *
 * **单次放行的封口**：只读调用不穿越审批边界，闸门会按「未穿越边界」静默放行、不出卡，
 * 单次放行就落了空。所以置位而副作用是只读或未声明时同样抛出，按审批失败处理（fail-closed）。
 */
function declaredFactsOf(tool: Tool, call: ToolCallRecord): DeclaredFacts {
  const security = tool.security;
  const effect = security?.effectOf?.(call.input) ?? security?.effect;
  const userOnce = security?.userOnceOf?.(call.input) === true;
  if (userOnce && (effect === undefined || effect === 'read')) {
    throw new TypeError(`工具 ${call.name} 声明了单次放行，但这次调用的副作用是只读或未声明。`);
  }
  return { effect, userOnce, action: actionLineOf(security?.actionOf?.(call.input)) };
}

export interface ToolAuthorizationOptions {
  readonly gate?: ApprovalGate | undefined;
  readonly context?: ToolContext | undefined;
}

/**
 * 走一次审批，再把这次运行的**任务预先批准**叠上去。
 *
 * ## 为什么强制点在这里
 *
 * 宿主拿不到"之后再决定"的钩子：管线里那个
 * `decision !== 'allowed-once'` 当场把结局变成一条 `ok:false` 的工具结果，
 * **工具根本没执行**；而 `TOOLS_PRE_EXECUTE` 排在审批之后，且只能 `deny` /
 * `substitute`——它没有"把不放行改成放行"这个能力，也不该有。
 *
 * ## 为什么不是"给闸门配一个总是同意的应答方"
 *
 * 那条路绕过的正是 core 唯一的强制点，而且绕过去之后审计分不清是谁放的行：
 * `answeredVerdict` 给放行填的固定文案是「用户本次允许该操作。」，于是机器放行与
 * 人点头在 `ApprovalOutcome` 里逐字节不可区分。这里的做法相反——闸门照旧产生
 * `unavailable` / `no-channel` 并归档它，`applyPreapproval` 在它之外另起一条
 * 成因为 `preapproved` 的结局。两条记录共用同一个 `approvalId`。
 *
 * **置位单次放行的调用不叠预批准**：单次放行只认人工当场点头，有审批策略时策略链
 * （`userOnceDecision`）本就不看任务预批准；闸门不带策略时封口结局没有裁决来源，
 * 叠上去会被改判为放行，所以在这里同样不叠。
 */
export async function authorizeToolCall(
  options: ToolAuthorizationOptions,
  tool: Tool,
  call: ToolCallRecord,
): Promise<ApprovalOutcome | undefined> {
  const gate = options.gate;
  if (gate === undefined) {
    return undefined;
  }
  const target =
    options.context === undefined
      ? undefined
      : tool.security?.target?.(call.input, options.context);
  const { effect, userOnce, action } = declaredFactsOf(tool, call);
  const toolTitle = tool.uiPresentation?.title;
  const outcome = await gate.authorize({
    callId: call.callId,
    toolName: call.name,
    input: call.input,
    ...(toolTitle === undefined ? {} : { toolTitle }),
    ...(action === undefined ? {} : { action }),
    ...(userOnce ? { userOnce: true } : {}),
    ...(effect === undefined ? {} : { effect }),
    ...(target === undefined ? {} : { target }),
    pathTarget: tool.security?.pathTarget,
    searchesDescendants: tool.security?.searchesDescendants,
    networkAccess: tool.security?.networkAccess,
    /*
     * **这次运行的沙箱模式**，只给「本次任务内这个工具不再逐条问」那一档用
     * （`ApprovalMatcher` 的 `tool`）。它不在任何目标匹配器里：`command` 只带命令哈希，
     * `exact-call` 只带入参摘要。不交这一份，那一档候选永远生成不出来——
     * 而它正是 78% 推不出命令模式的调用唯一的出路。
     */
    ...(options.context === undefined ? {} : { sandboxMode: options.context.policy.mode }),
    requiresApproval:
      requiresSandboxWriteApproval(target, options.context, tool.security, call.input) ||
      (options.context?.policy.mode === 'read-only' &&
        (effect === 'write' || effect === 'destructive')),
  });
  return userOnce ? outcome : applyPreapproval(outcome, gate.preapproval);
}
