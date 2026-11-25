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
 * | `ran-but-retryable` 跑了，但没跑完 | 墙钟超时 | 结果回给模型；**计入另一份更宽的预算** |
 * | `never-ran` 命令从未执行 | 沙箱不可用、执行完整性不足、运行器没起来 | **终止运行**，重试无意义 |
 * | `invalid-call` 调用本身不合法 | 未读先写、零匹配、多匹配未声明、命令名不存在 | 结果回给模型，**不计入失败预算** |
 *
 * 第四类为什么不计预算：它是模型**能靠读结果自行改对**的一类错误，正是我们希望它
 * 多试几次的地方。把它算进预算，等于因为模型认真按提示纠错而惩罚它。
 * 第一类反过来：命令真跑了还失败，重复同一条路的收益迅速趋近于零，需要一个刹车。
 *
 * ## 第二类是后加的，它修的是一次实测事故
 *
 * 超时此前与"编译报错"同档收费。两者的下一步完全不同：编译报错说的是"这条路走不通"，
 * 而超时说的是"这条路没走完"——装依赖被墙钟收走、第二次走缓存就过了，是再常见不过的
 * 轨迹。同档收费的后果是一次装依赖失败与一次真故障等价，而它们在**重试价值**上差着
 * 一个数量级。另立一档、另给一份更宽的预算，两件事因此各自有刹车、且刹车松紧不同。
 *
 * **不把它归 `invalid-call`（不计费）**：超时真金白银烧墙钟（每次一个完整的 `timeoutMs`），
 * 完全不计费等于允许模型用二十次两分钟的超时把一小时耗光而没有任何一处拦得住。
 */
import type { ToolErrorCode, ToolResult } from '../tools/types.js';

export const TOOL_FAILURE_CLASSES = [
  'ran-and-failed',
  'ran-but-retryable',
  'never-ran',
  'invalid-call',
] as const;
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
  // 资源类的两个码都归这一类：模型读了结果就知道该换一个标识或换一条路，
  // 而重试同一个标识永远是同样的结果——既不该计预算，也不该终止运行。
  'resource-not-found': 'invalid-call',
  'resource-removed': 'invalid-call',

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
  /*
   * **可写运行里的沙箱拒绝，与只读那一档同一档处置。**
   *
   * 不归 `never-ran`：命令真的跑了，而且模型完全可以换一条不碰那个边界的路继续干活
   * ——因为它伸手摸了一次被拦的动作就把整轮掐掉，惩罚远超过错。
   *
   * 不归 `invalid-call`：那一档不计费，前提是"模型读了结果就能改对"。被拦下的动作
   * 改不改得对要看它想干什么，而这里判不出来——不计费等于放开一条可以无限撞的路。
   *
   * **也别把它加进 `RUN_FIXED_FAILURE_CODES`**（那张名单在本文件下方）。
   * 这段注释此前写着"边界是这次运行的固定属性，改不对，重试收益恒为零"——那句话
   * 逐字命中了那张名单的收录判据，独立评审指出：照它办的人会把这个码收进去，
   * 而那意味着一次越界写入撞三次就终止整轮。**判据不成立**：`read-only-mode` 说的是
   * "这次运行不许写"，换什么路径都一样；而 denial 拦的是**某个具体动作**
   * （出网、某个系统调用、某个落点），换一条不碰它的路完全可能成。
   */
  'sandbox-denied': 'ran-and-failed',
  'read-failed': 'ran-and-failed',
  'write-failed': 'ran-and-failed',
  /*
   * **跑了但没跑完，自成一档。** 它与下面那一格的区别是"重试价值"：一条超时的命令
   * 第二次可能就过了（依赖装到一半被收走、第二次走缓存），而一条编译失败的命令
   * 原样再跑一次必然同样失败。合档收费的后果是前者按后者的松紧被刹住。
   *
   * **仍然计费，只是计在另一份更宽的预算上**：超时烧的是墙钟，不计费等于给了一条
   * 把一小时耗光而无人拦阻的路。
   */
  timeout: 'ran-but-retryable',
  'command-failed': 'ran-and-failed',
  'search-failed': 'ran-and-failed',
  'external-tool-failed': 'ran-and-failed',
  'external-tool-unavailable': 'ran-and-failed',
} satisfies Readonly<Record<ToolErrorCode, ToolFailureClass>>;

/**
 * **命令压根调不起来**的两个退出码，取自 shell 的惯例：`127` = 命令不存在、
 * `126` = 找到了但不可执行。
 *
 * ## 为什么要为这两个数破一次「查表」的整齐
 *
 * `command-failed` 这一格混着三种性质完全不同的东西：**把命令名写错了**（读了结果
 * 就能改对）、**环境抖动**（重试大概率能成）、**真故障**（重试无意义）。三种全按第三种
 * 收费，而第一种在性质上就是 `invalid-call` 的定义——"模型读了结果就能改对"。
 * 一次把脚本名记错的调用与一次真故障等价扣费，是这一格最刺眼的一处误伤。
 *
 * 判据不需要猜：这两个数是 POSIX shell 写了几十年的约定，且**只在 `command-failed`
 * 这一格生效**——别的失败码压根没有退出码这个概念。
 *
 * ## 已知口子
 *
 * **这两个数不是标准**。PowerShell 不保证同样的取值，Windows 上这条分流可能不生效。
 * 那时退回现状（照旧计预算），不会比今天更糟——这条分流只做减法，不放宽任何边界。
 */
export const NOT_INVOCABLE_EXIT_CODES: readonly number[] = [127, 126];

/**
 * 给一个失败结果定类。
 *
 * 成功的结果没有类别（返回 `undefined`）。**没带码的失败按 `ran-and-failed` 处理**：
 * 既不能当成"从未执行"（那会因为一个缺字段就终止整次运行），也不能当成"不合法调用"
 * （那会让它不计预算，从而真的可以无限重试）。归进第一类等于说"回给模型，但有刹车"，
 * 这是四者里唯一对未知情形安全的选择。
 *
 * **`command-failed` 多一道退出码细化**（见 `NOT_INVOCABLE_EXIT_CODES`）。这一处
 * 刻意不写进 `TOOL_FAILURE_CLASSIFICATION`：那张表回答"这个**码**属于哪一类"，
 * 是一张能被 `satisfies` 全覆盖检查的纯查表；而这里问的是"这一**次**失败属于哪一类"。
 * 混进去会让那张表不再是常量，全覆盖那道编译期检查当场失去意义。
 *
 * 退出码判不出来（`undefined` / `null`，被信号杀死时就是 `null`）时**退回 `ran-and-failed`**
 * ——不许因为判不出就不计费，那是把"不知道"读成了"没问题"。
 */
export function classifyToolFailure(result: ToolResult): ToolFailureClass | undefined {
  if (result.ok) {
    return undefined;
  }
  if (result.code === undefined) {
    return 'ran-and-failed';
  }
  if (result.code === 'command-failed' && isNotInvocable(result.exitCode)) {
    return 'invalid-call';
  }
  return TOOL_FAILURE_CLASSIFICATION[result.code];
}

/** 退出码是不是「这条命令压根调不起来」。判不出来时一律为否（见上）。 */
function isNotInvocable(exitCode: number | null | undefined): boolean {
  return typeof exitCode === 'number' && NOT_INVOCABLE_EXIT_CODES.includes(exitCode);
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
 * 是否计入**重试预算**——那份更宽的第二份预算，`ran-but-retryable` 独用。
 *
 * 与上一个函数**必须是两个谓词，不是一个带参数的**：两份预算各有自己的计数器与上限，
 * 而"这次失败往哪个计数器上记"正是这两个谓词回答的问题。合成一个返回"记哪儿"的函数，
 * 调用点就得再写一次分支，而分支写错不会有任何东西报错。
 */
export function countsAgainstRetryBudget(failure: ToolFailureClass | undefined): boolean {
  return failure === 'ran-but-retryable';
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
 * 只读派生运行被要求把报告存到文件。它用 shell 的写命令被拒 → 换语言运行时的文件 API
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

/**
 * 截断刹车：**连续几步**模型发出的工具调用**全都**入参残缺，就终止运行。
 *
 * ## 为什么需要它
 *
 * 入参残缺归 `invalid-call`（不计失败预算），理由是"模型读了结果换个更小的调用就能
 * 改对"——一两次确实如此。但它最常见的成因是入参太长、撞了本轮输出上限，而**下一步
 * 的输出上限一个字都没变**：模型照旧先说一句"现在写入完整文件："，再把同一份长入参
 * 发出来，在同一个位置被截第二次、第三次……不计预算的一类于是没有任何刹车，直到撞上
 * 几千步的轮数上限。用户看到的是模型一遍遍重复同一句话，像模型退化，根子在这里。
 *
 * ## 判据
 *
 * - **只数截断**：端点报了 `max_output_tokens` 且调用残缺才算。写完了但语法错的调用
 *   不是这一类——模型读了解析器的原话就改得对（`pipeline.ts` 的 `syntaxErrorMessage`）；
 * - **先放大、后刹车**：每一步截断都已由 `escalateTruncation` 放大上限重来过一次，
 *   这里数到的是"放大之后仍然装不下"的步数，不是第一次截断；
 * - **"全都"残缺才计一步**：同一步里有一个调用解析成功，说明模型已经在拆分，是进展；
 * - **连续**才算：中间任何一步没有残缺调用就清零——隔很久撞一次是正常的学习轨迹；
 * - 取 3，与死路刹车同一个理由：前两次是"被告知、改小"的正常轨迹，第三次还一模一样
 *   就不是在改了。
 */
export const DEFAULT_MAX_TRUNCATED_TOOL_STEPS = 3;

/**
 * 工具调用被输出上限截断时，放大重来的上限区间（`loop/step.ts` 的 `escalateTruncation`）。
 *
 * 下限：截断时实测输出量很小（端点缺省值只有几千）也至少给到这么多——翻倍到八千
 * 往往仍然不够写一个中等文件，而每多截断一次就多烧一整次请求。
 * 上限：再大的值多数端点直接拒绝（超过模型本身的最大输出），拒绝之后也只是退回原结果，
 * 给一个注定被拒的数只是白发一次请求。
 */
export const ESCALATED_OUTPUT_FLOOR = 16_384;
export const ESCALATED_OUTPUT_CEILING = 65_536;

/** 放大重来时发给宿主的通知码。 */
export const OUTPUT_BUDGET_RAISED_CODE = 'MODEL_OUTPUT_BUDGET_RAISED';
/** 端点拒绝了放大后的上限、退回原结果时的通知码。 */
export const OUTPUT_BUDGET_REJECTED_CODE = 'MODEL_OUTPUT_BUDGET_REJECTED';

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
  /**
   * 工具入参**连续几步**都没写完就被截断（`DEFAULT_MAX_TRUNCATED_TOOL_STEPS`）。
   *
   * 不并进 `TOOL_FAILURE_DEAD_END`：那一档的下一步是"改运行配置或换一件事做"，
   * 这一档的下一步是"把单次输出放大，或让任务分段写"——同一句建议对另一半是错的。
   */
  'TOOL_INPUT_TRUNCATED',
  /** 必要结果说明及信封无法容纳，保留结果但不再调用模型。 */
  'TOOL_OUTPUT_BUDGET_EXCEEDED',
  /** 模型调用最终失败（重试与降级都用尽）。 */
  'MODEL_CALL_FAILED',
  /** 运行被中止。 */
  'RUN_ABORTED',
] as const;
export type LoopErrorCode = (typeof LOOP_ERROR_CODES)[number];
