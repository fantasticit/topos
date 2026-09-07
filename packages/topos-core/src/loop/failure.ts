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
 * 分类表。约束成 `Record<ToolErrorCode, …>`：新增一个失败码却忘了给它定分类，
 * **编译当场失败**。没有这条机器检查，新码会默默落进兜底分支，
 * 而兜底分支恰恰是最不该由沉默决定的地方。
 *
 * ## 为什么是 `satisfies` 而不是类型标注
 *
 * 标注会把每一格的类型抹平成 `ToolFailureClass`，于是**「哪几个码属于 never-ran」
 * 这件事在类型上就没了**。`satisfies` 一样当场检查全量覆盖，但把字面量留住，
 * 下游因此能从这张表**派生**出 never-ran 家族，而不是照抄一份第二真相
 * （`@topos/doctor` 的 `attribution.ts` 正是这么用的：它那张细化表少一格时编译当场红）。
 *
 * 别改回标注：改回去不会有任何东西在 core 里变红，红的会是下游那张表——
 * 而它红的时候，看到的人未必知道原因在这一行。
 */
export const TOOL_FAILURE_CLASSIFICATION = {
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
  'approval-target-changed': 'never-ran',

  // ── 命令执行了但失败：这才是"把结果丢回去让它换路"的正主 ────────────────
  /*
   * **只读运行里的写入尝试归第一类，刻意不归另外两类。**
   *
   * 不归 `never-ran`：那一档会**终止整次运行**，而只读会话里模型完全可以继续
   * 干只读的活（读、查、报结论）。因为它伸手摸了一次写工具就把整轮掐掉，
   * 惩罚远超过错。
   *
   * 不归 `invalid-call`：那一档不计失败预算，理由是"模型读了结果就能改对"。
   * 这里改不对——只读是**运行的固定属性**，重试同一条路的收益恒为零，
   * 需要一个刹车。归进第一类正是"回给模型，但有刹车"。
   */
  'read-only-mode': 'ran-and-failed',
  'read-failed': 'ran-and-failed',
  'write-failed': 'ran-and-failed',
  timeout: 'ran-and-failed',
  'command-failed': 'ran-and-failed',
  'search-failed': 'ran-and-failed',
  'external-tool-failed': 'ran-and-failed',
  'external-tool-unavailable': 'ran-and-failed',
} satisfies Readonly<Record<ToolErrorCode, ToolFailureClass>>;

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

/**
 * **运行固定属性**类的失败码：同一次运行里，它的答案恒定。
 *
 * ## 它与上面那张分类表是**正交**的两件事
 *
 * 分类表回答「这次失败该怎么处置」，这张名单回答「**再问一次**有没有可能得到别的答案」。
 * 一个码可以既是 `ran-and-failed`（命令真跑了、结果回给模型、计预算）又在这张名单里
 * （但重复问下去恒定失败）——`read-only-mode` 正是这一格。
 *
 * ## 为什么需要它：一次实测事故
 *
 * 只读子代理被要求把报告存到文件。它用 shell 的写命令被拒 → 换语言运行时的文件 API
 * 被拒 → 再换第三种写法……**反复 12 次**，正好撞满 `DEFAULT_MAX_TOOL_FAILURES` 才停。
 * 失败预算是响了，只是响得太贵：12 次失败 = 12 次完整的模型请求，而答案在第一次就
 * 已经确定。失败预算按「失败了多少次」计数，它**分辨不出**「12 次不同的失败」与
 * 「同一堵墙撞了 12 次」——而这两者的下一步完全不同。
 *
 * ## 收录判据（严格，宁缺毋滥）
 *
 * 只收「**与入参无关、与这次运行的配置绑定**」的码。`read-only-mode` 合格：只读是
 * 运行的属性，换路径、换 `scope`、换写入类工具、换一门语言的文件 API，答案逐字相同。
 *
 * 反例逐条说清楚，免得将来有人顺手往里加：
 *
 *  - `command-failed`：一条编译失败的命令改对之后就过了，重复不等于死路；
 *  - `path-outside-workspace`：换一个工作区内的路径就成，是**入参**的毛病；
 *  - `no-match` / `file-not-read`：整个第三类的前提就是"模型读了结果能改对"；
 *  - `never-ran` 那一族：它们**一次就终止整轮**，压根轮不到这张名单。
 *
 * **不归 `never-ran`、也不改 `read-only-mode` 的分类**：那两条路各自的代价写在上面
 * 那段注释里，一个字都没过期——本名单管的只有"重复"这一件事。
 */
export const RUN_FIXED_FAILURE_CODES = [
  'read-only-mode',
] as const satisfies readonly ToolErrorCode[];

export type RunFixedFailureCode = (typeof RUN_FIXED_FAILURE_CODES)[number];

/**
 * 死路刹车的上限。**必须严格小于失败预算**，否则这道闸永远轮不到它响。
 *
 * 取 3 而不是 1 或 2：原裁决明写「因为它伸手摸了一次写工具就把整轮掐掉，惩罚远超过错」，
 * 而"试一次、被告知、改去干只读的活"是一条完全正常的轨迹。给到三次，那条轨迹一步没动，
 * 而"换一种 API 再试"这种模式在第三次就被认出来。
 */
export const DEFAULT_MAX_RUN_FIXED_FAILURES = 3;

/** 这个失败码是不是「同一次运行里答案恒定」的那一类。没带码的一律不是。 */
export function isRunFixedFailure(code: ToolErrorCode | undefined): boolean {
  return code !== undefined && (RUN_FIXED_FAILURE_CODES as readonly string[]).includes(code);
}

/** 循环层的错误码。与工具失败码分开：它们描述的是**运行**为什么停，不是某次调用为什么失败。 */
export const LOOP_ERROR_CODES = [
  /** 有工具调用根本没能执行（沙箱不可用一类），继续问模型没有意义。 */
  'TOOL_EXECUTION_IMPOSSIBLE',
  /** 反复执行失败，失败预算耗尽。 */
  'TOOL_FAILURE_BUDGET_EXHAUSTED',
  /**
   * 同一条**答案恒定**的路反复撞，判为死路。
   *
   * 与上一条**必须分开**：预算耗尽说的是"失败了很多次"，下一步是去读工具最后几次的
   * 输出、把那件事解决掉；这一档说的是"这条路本身是死的"，下一步是**换一件事做**，
   * 或者由人把这次运行的配置改掉（只读那一档就是"把沙箱模式放到 workspace-write"）。
   * 合成一个码，用户读到的建议对其中一半的情形是错的。
   */
  'TOOL_FAILURE_DEAD_END',
  /** 模型调用最终失败（重试与降级都用尽）。 */
  'MODEL_CALL_FAILED',
  /** 运行被中止。 */
  'RUN_ABORTED',
] as const;
export type LoopErrorCode = (typeof LOOP_ERROR_CODES)[number];
