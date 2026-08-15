/**
 * 工具失败的三类分流（design D3）。
 *
 * **工具返回的是结果不是异常，因此分流必须由循环做。** 工具无法自己「终止轮次」——
 * 它只能如实报告发生了什么。若循环把所有失败一律当作「把错误告诉模型，让它换个方式
 * 再来」，fail-closed 就会退化成**模型收到一条错误后原地重试**：沙箱不可用时它会
 * 一遍遍重试同一条命令，而每一次都同样不可用。一次运行于是变成一串完全相同的失败，
 * 烧光轮次预算，最后以一个看不出根因的「最大轮数」收场。
 *
 * | 类别 | 例子 | 循环的处置 |
 * |---|---|---|
 * | `ran-and-failed` 命令执行了但失败 | 非零退出、编译报错、读写失败 | 结果回给模型，它换路走；**计入失败预算** |
 * | `never-ran` 命令从未执行 | 沙箱不可用、执行完整性不足、运行器没起来 | **终止运行**，重试无意义 |
 * | `invalid-call` 调用本身不合法 | 未读先写、零匹配、多匹配未声明 | 结果回给模型，**不计入失败预算** |
 *
 * 第三类为什么不计预算：它是模型**能靠读结果自行改对**的一类错误，正是我们希望它
 * 多试几次的地方。把它算进预算，等于因为模型认真按提示纠错而惩罚它。
 * 第一类反过来：命令真跑了还失败，重复同一条路的收益迅速趋近于零，需要一个刹车。
 */
import type { ToolErrorCode, ToolResult } from '../tools/types.js';

export const TOOL_FAILURE_CLASSES = ['ran-and-failed', 'never-ran', 'invalid-call'] as const;
export type ToolFailureClass = (typeof TOOL_FAILURE_CLASSES)[number];

/**
 * 分类表。写成 `Record<ToolErrorCode, …>`：新增一个失败码却忘了给它定分类，
 * **编译当场失败**。没有这条机器检查，新码会默默落进兜底分支，
 * 而兜底分支恰恰是最不该由沉默决定的地方。
 */
export const TOOL_FAILURE_CLASSIFICATION: Readonly<Record<ToolErrorCode, ToolFailureClass>> = {
  // ── 调用本身不合法：模型读了结果就能改对 ────────────────────────────────
  'invalid-input': 'invalid-call',
  'path-outside-workspace': 'invalid-call',
  'file-not-read': 'invalid-call',
  'no-match': 'invalid-call',
  'multiple-matches': 'invalid-call',
  'unknown-skill': 'invalid-call',
  // 产物类的两个码都归第三类：模型读了结果就知道该换一个标识或换一条路，
  // 而重试同一个标识永远是同样的结果——既不该计预算，也不该终止运行。
  'artifact-not-found': 'invalid-call',
  'artifact-cleaned': 'invalid-call',

  // ── 命令从未执行：换个说法再问一遍不会有任何变化 ────────────────────────
  'sandbox-unavailable': 'never-ran',
  'sandbox-mode-not-confinable': 'never-ran',
  'enforcement-insufficient': 'never-ran',
  'sandbox-runner-failure': 'never-ran',
  'launch-failed': 'never-ran',

  // ── 命令执行了但失败：这才是"把结果丢回去让它换路"的正主 ────────────────
  'read-failed': 'ran-and-failed',
  'write-failed': 'ran-and-failed',
  timeout: 'ran-and-failed',
  'command-failed': 'ran-and-failed',
  'search-failed': 'ran-and-failed',
};

/**
 * 给一个失败结果定类。
 *
 * 成功的结果没有类别（返回 `undefined`）。**没带码的失败按 `ran-and-failed` 处理**：
 * 既不能当成"从未执行"（那会因为一个缺字段就终止整次运行），也不能当成"不合法调用"
 * （那会让它不计预算，从而真的可以无限重试）。归进第一类等于说"回给模型，但有刹车"，
 * 这是三者里唯一对未知情形安全的选择。
 */
export function classifyToolFailure(result: ToolResult): ToolFailureClass | undefined {
  if (result.ok) {
    return undefined;
  }
  return result.code === undefined ? 'ran-and-failed' : TOOL_FAILURE_CLASSIFICATION[result.code];
}

/** 是否必须终止运行。**这一行就是 fail-closed 不退化成原地重试的地方。** */
export function isFatalFailure(failure: ToolFailureClass | undefined): boolean {
  return failure === 'never-ran';
}

/** 是否计入失败预算。 */
export function countsAgainstBudget(failure: ToolFailureClass | undefined): boolean {
  return failure === 'ran-and-failed';
}

/** 循环层的错误码。与工具失败码分开：它们描述的是**运行**为什么停，不是某次调用为什么失败。 */
export const LOOP_ERROR_CODES = [
  /** 有工具调用根本没能执行（沙箱不可用一类），继续问模型没有意义。 */
  'TOOL_EXECUTION_IMPOSSIBLE',
  /** 反复执行失败，失败预算耗尽。 */
  'TOOL_FAILURE_BUDGET_EXHAUSTED',
  /** 模型调用最终失败（重试与降级都用尽）。 */
  'MODEL_CALL_FAILED',
  /** 运行被中止。 */
  'RUN_ABORTED',
] as const;
export type LoopErrorCode = (typeof LOOP_ERROR_CODES)[number];
