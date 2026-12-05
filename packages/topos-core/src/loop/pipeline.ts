/**
 * 并行工具执行（design D6）。
 *
 * **难点不是并发，是并行加审批。** 三条约束单独看都不难，凑在一起才要命：
 *
 *  1. **一个被拒绝，不得丢弃另外几个已完成的结果。** 所以这里没有一处 `Promise.all`
 *     配合抛异常——拒绝在本模块里是一种**结局**，不是一个异常。任何一条把拒绝
 *     写成 `throw` 的实现，都会在 `await Promise.all` 处把兄弟调用的结果一起丢掉。
 *  2. **审批标识绑定具体调用，批准后不重新解析参数。** 执行用的是
 *     `approval.input`（审批时冻结的快照），而不是回头去读 `call.input`。
 *     "批准与执行之间参数被替换"是审批机制最经典的绕过，而它恰好在并行场景下
 *     最容易发生：几个调用的参数对象常常来自同一份被复用的解析结果。
 *  3. **写类工具目标路径冲突时退化为串行。** 两个 `Edit` 改同一个文件并发跑，
 *     后写的那个会基于前一个写之前的内容做精确匹配——要么匹配失败，要么覆盖掉
 *     前一次的修改。二者都比"慢一点"糟得多。
 *
 * 事件侧只有一条规矩：**每个工具事件都带 `callId`**，包括被拒绝与被取消的调用。
 * 界面按 `callId` 分组，而不是按到达顺序拼接——并发下到达顺序毫无意义。
 */
import type { ToolKind } from '../protocol/events.js';
import type { ApprovalMatcher } from '../protocol/requests.js';
import { parseToolInput } from '../model/index.js';
import type { EventBus } from '../registry/events.js';
import { applyPreapproval } from '../security/approval.js';
import { matchesApprovalTarget } from '../security/approval-policy.js';
import { approvalInputDigest } from '../security/approval-policy-gate.js';
import type { ApprovalGate, ApprovalOutcome } from '../security/types.js';
import type { ToolCallRecord } from '../session/types.js';
import {
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolResult,
  type ToolOutputBudget,
} from '../tools/types.js';
import { requiresSandboxWriteApproval } from '../tools/security.js';

import { TOOLS_POST_EXECUTE, TOOLS_PRE_EXECUTE, type ToolPreDecision } from './events.js';
import { classifyToolFailure } from './failure.js';
import { outputPolicyOf, outputBudgetOf, presentToolOutcome } from './tool-output.js';
import type { ToolOutputPolicy } from './tool-output.js';
import {
  defaultToolKind,
  type AgentEventSink,
  type ToolCallOutcome,
  type ToolKindResolver,
} from './types.js';

export interface ToolDispatchOptions {
  readonly runId: string;
  readonly contextWindowTokens?: number | undefined;
  readonly tools: readonly Tool[];
  /**
   * 工具执行上下文。**可缺省，但缺省时任何工具都执行不了**——
   * 装配漏了它必须变成一条模型看得见的、说得清的失败，而不是一个 `undefined` 崩溃：
   * 后者会把一次装配错误伪装成运行时故障。
   */
  readonly context?: ToolContext | undefined;
  readonly events?: AgentEventSink | undefined;
  readonly bus?: EventBus | undefined;
  readonly gate?: ApprovalGate | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly kindOf?: ToolKindResolver | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * 不在 `tools` 里的名字回给模型的话（延迟加载：在全集里、尚未广告）。返回 `undefined`
   * 即按未知工具处理。两者同属「调用不合法」，都不计失败预算。
   */
  readonly unavailable?: ((name: string) => string | undefined) | undefined;
}

interface BatchDispatchOptions extends ToolDispatchOptions {
  readonly outputPolicy: ToolOutputPolicy;
  readonly batchSize: number;
}

/**
 * 写类工具的目标路径。
 *
 * 只认几个约定字段名而不去猜：猜错的代价是**该串行的没串行**（数据竞争），
 * 而漏认一个字段名的代价只是多并行了一次——后者可以靠工具自己的登记册兜住，
 * 前者不能。工具自定义参数名时由宿主传 `kindOf` 与自己的冲突键实现。
 */
const PATH_FIELDS = ['path', 'file_path', 'filePath'] as const;

function targetPathOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const record = input as Record<string, unknown>;
  for (const field of PATH_FIELDS) {
    const value = record[field];
    if (typeof value === 'string' && value.trim() !== '') {
      return value;
    }
  }
  return undefined;
}

/**
 * 把调用分成若干条"车道"：同车道内串行，车道之间并行。
 *
 * 写同一个目标的调用落在同一条车道，其余每个调用各占一条。
 * 注意冲突键取的是**模型写下的路径字符串**而非解析后的真实路径——
 * 解析要 I/O，而这里只需要一个保守的分组：同一个字符串一定冲突，
 * 不同字符串可能指向同一文件（`./a` 与 `a`），那种情形由工具的先读后写登记册兜底。
 */
function laneKeyOf(call: ToolCallRecord, index: number, kind: ToolKind): string {
  if (kind !== 'write') {
    return `solo:${index}`;
  }
  const target = targetPathOf(call.input);
  return target === undefined ? `solo:${index}` : `write:${target}`;
}

export function planLanes(
  calls: readonly ToolCallRecord[],
  kindOf: ToolKindResolver,
): readonly (readonly ToolCallRecord[])[] {
  const lanes = new Map<string, ToolCallRecord[]>();
  calls.forEach((call, index) => {
    const key = laneKeyOf(call, index, kindOf(call.name));
    const lane = lanes.get(key);
    if (lane === undefined) {
      lanes.set(key, [call]);
    } else {
      lane.push(call);
    }
  });
  return [...lanes.values()];
}

/** 已中止的调用回给模型的结果；不经分发就得出取消结局的调用方取同一份，不另写一句。 */
export const CANCELLED: ToolResult = {
  ok: false,
  code: 'invalid-input',
  output: '运行已被中止，该工具调用未执行。',
};

function statusOf(result: ToolResult): 'ok' | 'error' {
  return result.ok ? 'ok' : 'error';
}

interface Attempt {
  readonly result: ToolResult;
  readonly status: ToolCallOutcome['status'];
  readonly approval: ApprovalOutcome | undefined;
}

/**
 * 调用**根本没有名称**。与未知工具名同一类（调用不合法），但必须说得更准。
 *
 * 它来自一种真实的端点形态：工具调用分片始终不带 `function.name`。传输层如今照样把
 * 这次调用交出来（名字留空），而不是让它在归一层原地消失——**静默丢弃一次工具调用
 * 比报错危险得多**：模型以为自己调了，用户以为它没调过，两边都不会去查。
 *
 * 不复用 `unknownTool('')`：那条消息会说成「没有名为（空）的工具，请从工具表里选一个」，
 * 而模型的问题不是选错了名字，是这次调用压根没带名字——照那条提示改，它只会重发一遍
 * 同样的东西。
 */
function unnamedTool(): Attempt {
  return {
    result: toolFailure(
      'invalid-input',
      '这次工具调用没有名称，本次未执行：收到的调用分片里始终没有工具名，无从判断该执行哪个工具。' +
        '请带上工具表里的名字把这次调用完整地重发一遍。',
    ),
    status: 'error',
    approval: undefined,
  };
}

/** 未知工具名是**调用不合法**，不是执行失败：模型改个名字就能对。 */
function unknownTool(name: string): Attempt {
  return {
    result: toolFailure(
      'invalid-input',
      `没有名为 ${name} 的工具。请从工具表里选一个存在的名字，不要臆造。`,
    ),
    status: 'error',
    approval: undefined,
  };
}

/** 工具在全集里、本步尚未广告：与未知工具同一类（调用不合法），措辞由广告方给。 */
function unavailableTool(message: string): Attempt {
  return {
    result: toolFailure('invalid-input', message),
    status: 'error',
    approval: undefined,
  };
}

/**
 * 回灌给模型的入参原文摘录上限。
 *
 * 够模型看出自己被截在哪，又不至于把一段几十 KB 的残缺 JSON 整个塞回上下文——
 * 而入参之所以残缺，最常见的原因恰恰就是它太长被截断了。
 */
const MALFORMED_INPUT_EXCERPT = 200;

/**
 * 入参不是合法 JSON。**属「调用本身不合法」，与未知工具名同一类**（design D3 第三类）。
 *
 * 归这一类的两条理由：其一，模型看得懂这条结果，**换一个更小的调用**就能改对——
 * 它是在学用法，不是在原地打转，因此**不计入失败预算**；其二，它显然不是
 * 「命令从未执行」——那一类之所以要终止运行，是因为换个说法再问一遍不会有任何变化，
 * 而这里换一次恰恰就好了。
 *
 * 判定放在审批与工具查找**之前**：一个连入参都解析不出来的调用，既不该拿去问审批
 * （审批要看的参数根本不存在），也不该去查工具表。
 *
 * ## 回话里**必须**写着换哪个方式，「请完整重发一遍」是条坏建议
 *
 * 入参残缺最常见的成因是它太长、撞上了这一轮的输出预算（`finish_reason: length`）。
 * 而模型没有更大的预算可用：**原样重发同一份入参会在同一个位置被截第二次**。
 * 于是那条建议把一次截断变成一串完全相同的截断，而本类刻意不计失败预算，正好让
 * 这串重复没有刹车，最后以一个看不出根因的「最大轮数」收场——与 `loop/failure.ts`
 * 开头描述的那种退化同一个形状，只是触发点从沙箱换成了入参长度。
 *
 * 措辞之外的那一半——**刹车**——后来补上了，但**没有改这里的分类**：本类仍不计失败
 * 预算，另由循环层数"连续几步全是残缺调用"，撞满即终止（`loop/failure.ts` 的
 * `DEFAULT_MAX_TRUNCATED_TOOL_STEPS`、`loop/step.ts` 的 `truncatedTooOften`）。
 * 这样 `design D3` 四类各自的计费语义一个字没动。
 *
 * 给的是两条**可执行**的退路，缺一条都不够：大段正文落成文件（解决「正文本身就超过
 * 一轮预算」，拆命令解决不了它），长命令拆成几次调用（解决「正文不长但步骤堆了太多」）。
 * 点名 `Write` 而不是只说「写文件」，与工具描述那一层同一条纪律：只说「别那么干」
 * 不给替代，模型的下一步是自己发明一个更贵的办法。
 *
 * **这条缺陷在 Windows 上先现形**：同一件事的命令文本在 PowerShell 上更长——路径里
 * 每个反斜杠进 JSON 都要写成两个、cmdlet 名字比 Unix 命令长一截、又没有 heredoc，
 * 于是写文件这类活儿的正文只能塞进命令的引号栈。撞预算的概率比 Unix 侧高得多，
 * 但缺陷本身与平台无关，修在这里对两边都成立。
 */
function malformedInput(call: ToolCallRecord, raw: string): Attempt {
  const excerpt =
    raw.length > MALFORMED_INPUT_EXCERPT
      ? `${raw.slice(0, MALFORMED_INPUT_EXCERPT)}…（已截断）`
      : raw;
  const parsed = parseToolInput(raw);
  return {
    result: toolFailure(
      'invalid-input',
      parsed.ok || parsed.incomplete
        ? `工具 ${call.name} 的入参不是合法 JSON，本次调用未执行。` +
            `这段 JSON 没有写完（字符串或括号没有闭合）；` +
            `原样重发同一份入参会在同一个位置再断一次。` +
            `请把这次调用改小再发：大段正文用 Write 落成文件（太长就拆成几个文件分几次写），` +
            `不要塞进命令或入参；步骤多的长命令拆成几次调用。` +
            `收到的原文是：${excerpt}`
        : syntaxErrorMessage(call.name, parsed.reason, raw),
    ),
    status: 'error',
    approval: undefined,
  };
}

/**
 * **写完了但写错了**：括号与字符串都闭合了，JSON 本身有语法错误。
 *
 * 与截断**必须分开说**。第一版不分，一律说"多半太长被截断，请改小"——一个几百字节的
 * `ask_user` 因为正文里一个没转义的双引号解析失败，模型照这句话一遍遍删减问题再发，
 * 每次都因为同一个引号失败，删到最后也发不出去。这里删减毫无用处，要做的是修正那一处。
 *
 * 摘录**围绕出错位置**取，而不是从头取：错误可能在几 KB 之后，从头摘两百个字符
 * 模型根本看不到错在哪。
 */
function syntaxErrorMessage(name: string, reason: string, raw: string): string {
  const position = /position (\d+)/u.exec(reason)?.[1];
  const at = position === undefined ? 0 : Number(position);
  const from = Math.max(0, at - MALFORMED_INPUT_EXCERPT / 2);
  const around = raw.slice(from, from + MALFORMED_INPUT_EXCERPT);
  return (
    `工具 ${name} 的入参 JSON 有语法错误，本次调用未执行。解析器的原话是：${reason}。` +
    '这不是长度问题，**不要删减内容**，照原样修正语法后重发即可。' +
    '最常见的原因是字符串正文里出现了没有转义的英文双引号（要写成 \\"，或改用中文引号「」）' +
    '或反斜杠（要写成 \\\\）。' +
    `出错位置附近的原文是：${from > 0 ? '…' : ''}${around}${from + around.length < raw.length ? '…' : ''}`
  );
}

async function decidePre(
  options: ToolDispatchOptions,
  call: ToolCallRecord,
  input: unknown,
): Promise<ToolPreDecision> {
  if (options.bus === undefined) {
    return { kind: 'proceed' };
  }
  return options.bus.run(TOOLS_PRE_EXECUTE, { runId: options.runId, call, input }, async () => ({
    kind: 'proceed',
  }));
}

/**
 * 走一次审批，再把这次运行的**任务预先批准**叠上去。
 *
 * ## 为什么强制点在这里
 *
 * 宿主拿不到"之后再决定"的钩子：下面那个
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
 */
async function authorize(
  options: ToolDispatchOptions,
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
  const effect = tool.security?.effectOf?.(call.input) ?? tool.security?.effect;
  const outcome = await gate.authorize({
    callId: call.callId,
    toolName: call.name,
    input: call.input,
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
  return applyPreapproval(outcome, gate.preapproval);
}

/**
 * **描述未来范围的那几种授权，不能当成本次执行的目标。**
 *
 * `command-pattern` 说的是"以后这一类命令都行"，`tool` 说的是"本次任务内这个工具都行"
 * ——两者都**不描述这一次调用**。把它们交给下面那道"审批后目标有没有变"的复核，
 * 复核会拿一个宽范围去比一个精确目标，当场判成"目标已变化"，于是**用户明明点了同意，
 * 工具却没执行**。这一条在加 `tool` 那一档时实测踩到过，是 `pipeline-tool-grant`
 * 那条用例抓出来的。
 *
 * 这一格要的始终是审批那一刻冻结下来的精确目标（`evaluatedTarget`）。
 */
const BROAD_GRANT_KINDS: ReadonlySet<ApprovalMatcher['kind']> = new Set([
  'command-pattern',
  'tool',
]);

function executionMatcherOf(approval: ApprovalOutcome | undefined): ApprovalMatcher | undefined {
  const matcher = approval?.grantedMatcher;
  return matcher !== undefined && BROAD_GRANT_KINDS.has(matcher.kind)
    ? approval?.evaluatedTarget
    : matcher;
}

function approvalTargetChanged(
  approval: ApprovalOutcome | undefined,
  executionMatcher: ApprovalMatcher | undefined,
  currentTarget: ApprovalMatcher,
): boolean {
  if (approval?.grantedMatcher === undefined) {
    return false;
  }
  return (
    executionMatcher === undefined ||
    (approval.grantedMatcher.kind === 'command-pattern' && executionMatcher.kind !== 'command') ||
    !matchesApprovalTarget(executionMatcher, currentTarget) ||
    (approval.evaluatedTarget !== undefined &&
      approvalInputDigest(approval.evaluatedTarget) !== approvalInputDigest(currentTarget))
  );
}

/**
 * 审批之前的入参预检（`Tool.precheck`）。必然失败的调用不进审批：卡上的会是一个不会发生的
 * 操作，「始终允许」却会留下真规则。
 *
 * 预检返回 `ok: true` 不算拒绝，照常审批——这道口子只能让调用更早失败，不能让它绕过审批。
 * 预检抛错与 `execute` 抛错同一形态折成结果：本模块对外承诺永不抛错、永不丢结果。
 */
function prechecked(tool: Tool, call: ToolCallRecord): Attempt | undefined {
  try {
    const rejected = tool.precheck?.(call.input);
    return rejected === undefined || rejected.ok
      ? undefined
      : { result: rejected, status: 'error', approval: undefined };
  } catch (error: unknown) {
    return {
      result: toolFailure(
        'command-failed',
        `工具 ${call.name} 执行时抛出异常：${error instanceof Error ? error.message : String(error)}`,
      ),
      status: 'error',
      approval: undefined,
    };
  }
}

/** 审批 + 执行。**参数只在这里取一次**，取的就是审批冻结后的那一份。 */
async function attempt(
  options: ToolDispatchOptions,
  tool: Tool,
  call: ToolCallRecord,
): Promise<Attempt> {
  const rejected = prechecked(tool, call);
  if (rejected !== undefined) {
    return rejected;
  }
  let approval: ApprovalOutcome | undefined;
  try {
    approval = await authorize(options, tool, call);
  } catch {
    // 损坏配置的异常可能含原文片段，不把它送进模型或会话事实链。
    return {
      result: toolFailure(
        'invalid-input',
        `工具 ${call.name} 未执行：审批策略读取或目标校验失败。重试无效，请告知用户检查安全中心的规则与设置。`,
      ),
      status: 'rejected',
      approval: undefined,
    };
  }
  if (approval !== undefined && approval.decision !== 'allowed-once') {
    return {
      result: { ok: false, code: 'invalid-input', output: approval.modelText },
      status: approval.decision === 'cancelled' ? 'cancelled' : 'rejected',
      approval,
    };
  }
  // 批准了就用审批时那份参数；没有闸门时才回落到原始参数。
  const input = approval === undefined ? call.input : approval.input;

  const pre = await decidePre(options, call, input);
  if (pre.kind === 'deny') {
    return {
      result: { ok: false, code: 'invalid-input', output: pre.reason },
      status: 'rejected',
      approval,
    };
  }
  if (pre.kind === 'substitute') {
    return { result: pre.result, status: statusOf(pre.result), approval };
  }

  const context = options.context;
  if (context === undefined) {
    return {
      result: toolFailure(
        'invalid-input',
        `工具 ${call.name} 无法执行：本次运行没有工具执行上下文（工作区、沙箱策略、对象库），重试无效，请告知用户。`,
      ),
      status: 'error',
      approval,
    };
  }

  try {
    const executionMatcher = executionMatcherOf(approval);
    const callContext =
      executionMatcher === undefined ? context : { ...context, callApproval: executionMatcher };
    const currentTarget = tool.security?.target?.(input, callContext) ?? {
      kind: 'exact-call' as const,
      toolId: call.name,
      inputHash: approvalInputDigest(input),
    };
    if (
      tool.security?.target !== undefined &&
      approvalTargetChanged(approval, executionMatcher, currentTarget)
    ) {
      const result = toolFailure(
        'approval-target-changed',
        `工具 ${call.name} 未执行：审批后重新解析出的实际目标已发生变化，运行到此终止。`,
      );
      await recordExecution(options, approval, result);
      return { result, status: 'error', approval };
    }
    const result = await tool.execute(input, callContext);
    await recordExecution(options, approval, result);
    if (!result.ok && callContext.signal?.aborted === true) {
      return { result, status: 'cancelled', approval };
    }
    return { result, status: statusOf(result), approval };
  } catch (error: unknown) {
    // 工具不该抛，抛了就是它自己的 bug。包成结果而不是让它炸穿循环：
    // 一个写坏的工具不该有能力终止整次运行，而模型看到这条消息还有机会换路。
    const result = toolFailure(
      'command-failed',
      `工具 ${call.name} 执行时抛出异常：${error instanceof Error ? error.message : String(error)}`,
    );
    await recordExecution(options, approval, result);
    return {
      result,
      status: 'error',
      approval,
    };
  }
}

async function recordExecution(
  options: ToolDispatchOptions,
  approval: ApprovalOutcome | undefined,
  result: ToolResult,
): Promise<void> {
  if (approval === undefined) {
    return;
  }
  const recorded = await options.gate?.recordExecution?.(approval, result);
  if (recorded !== 'unknown') {
    return;
  }
  options.events?.({
    type: 'notice',
    level: 'warn',
    code: 'topos.security.audit-result-unknown',
    message:
      `操作 ${approval.approvalId} 已执行，但执行结果未能写入安全审计。` +
      '该操作的审批记录保留在「设置 → 安全中心 → 审计日志」中，执行结果显示为未知。',
  });
}

/**
 * 五种进入执行的方式，按优先级：已中止 → 取消；调用没有名称 → 不合法调用；
 * 入参不是合法 JSON → 不合法调用；工具名不存在 → 不合法调用；否则照常走。
 *
 * **中止的检查放在最前**：一次已经被中止的运行不该再去问审批、更不该真的执行；
 * 而已经完成的兄弟调用的结果照样保留（它们在别的车道上早已收集）。
 *
 * **没有名称排在入参之前**：一个连自己调的是哪个工具都说不出的调用，先说这件事；
 * 反过来先报「入参不是合法 JSON」，模型会去修一段本来就无处可送的参数。
 *
 * 这三类都是**结果回给模型、但不计失败预算**的路，而不是让整次运行停下的理由——
 * 那正是这一系列修复要消灭的形态。
 */
async function settle(
  options: ToolDispatchOptions,
  toolsByName: ReadonlyMap<string, Tool>,
  call: ToolCallRecord,
): Promise<Attempt> {
  if (options.signal?.aborted === true) {
    return { result: CANCELLED, status: 'cancelled', approval: undefined };
  }
  if (call.name === '') {
    return unnamedTool();
  }
  if (call.malformedInput !== undefined) {
    return malformedInput(call, call.malformedInput);
  }
  const tool = toolsByName.get(call.name);
  if (tool === undefined) {
    const refusal = options.unavailable?.(call.name);
    return refusal === undefined ? unknownTool(call.name) : unavailableTool(refusal);
  }
  return attempt(options, tool, call);
}

interface ScopedContext {
  readonly budget: ToolOutputBudget | undefined;
  readonly context: ToolContext | undefined;
  /** 关闭上报通道。**必须在结束事件之前调**，否则迟到的进度会落在冻结之后。 */
  close(): void;
}

/**
 * 给这一次调用接上进度通道（协议 `tool.progress`）。
 *
 * `callId` 在这里被**绑死**，工具因此既不认识事件面也不认识自己的调用标识；
 * 并行时两个工具各写各的通道，界面按标识归位，不会把两路输出织成乱码。
 */
function scopeContext(options: BatchDispatchOptions, callId: string): ScopedContext {
  const budget = outputBudgetOf(
    callId,
    options.batchSize,
    options.contextWindowTokens,
    options.outputPolicy,
  );
  const base =
    options.context === undefined ? undefined : { ...options.context, outputBudget: budget };
  const emit = options.events;
  const scoped =
    base === undefined || options.signal === undefined ? base : { ...base, signal: options.signal };
  if (scoped === undefined || emit === undefined) {
    return { context: scoped, budget, close: () => {} };
  }
  let open = true;
  const progress = (text: string): void => {
    if (!open || text === '') {
      return;
    }
    try {
      emit({ type: 'tool.progress', callId, text });
    } catch {
      // 进度是纯观察品：宿主的出口炸了不该把一条本来跑得好好的命令带下水。
    }
  };
  return {
    context: { ...scoped, progress },
    budget,
    close: () => {
      open = false;
    },
  };
}

async function runOne(
  options: BatchDispatchOptions,
  toolsByName: ReadonlyMap<string, Tool>,
  call: ToolCallRecord,
): Promise<ToolCallOutcome> {
  const now = options.now ?? Date.now;
  const kind = (options.kindOf ?? defaultToolKind)(call.name);
  const startedAt = now();
  options.events?.({
    type: 'tool.started',
    callId: call.callId,
    kind,
    name: call.name,
    input: call.input,
  });

  const scoped = scopeContext(options, call.callId);
  const done = await settle({ ...options, context: scoped.context }, toolsByName, call);
  scoped.close();

  const failure =
    done.status === 'ok' || done.status === 'error' ? classifyToolFailure(done.result) : undefined;
  const outcome: ToolCallOutcome = {
    callId: call.callId,
    name: call.name,
    kind,
    status: done.status,
    result: done.result,
    failure,
    approval: done.approval,
    startedAt,
    durationMs: now() - startedAt,
  };

  const intercepted =
    options.bus === undefined
      ? outcome
      : await options.bus.run(
          TOOLS_POST_EXECUTE,
          { runId: options.runId, call, outcome },
          async () => outcome,
        );

  const finalized = await presentToolOutcome(
    intercepted,
    options.context?.blobs,
    scoped.budget,
    options.outputPolicy,
  );

  options.events?.({
    type: 'tool.finished',
    callId: finalized.callId,
    kind: finalized.kind,
    // 名称与类别一起重复携带：续传后才接入的消费者从未见过上面那条 tool.started，
    // 只给它一个调用标识等于让界面显示一串无意义的哈希。
    name: finalized.name,
    status: finalized.status,
    durationMs: finalized.durationMs,
    ...(finalized.result.ok
      ? {}
      : {
          error: {
            code: finalized.result.code ?? 'TOOL_FAILED',
            message: finalized.result.output,
            retryable: false,
          },
        }),
  });
  return finalized;
}

/**
 * 并发执行一次响应里的全部工具调用。
 *
 * **永不抛错，永不丢结果**：返回的数组与 `calls` 一一对应且顺序一致，
 * 无论其中几个被拒绝、被取消或抛了异常。顺序按入参而非完成时间，
 * 是为了让"回给模型的工具结果"与"模型发出的调用"保持同一个顺序——
 * 按完成时间排会让同一批调用在两次运行里得到不同的历史。
 */
export async function dispatchToolCalls(
  calls: readonly ToolCallRecord[],
  options: ToolDispatchOptions,
): Promise<readonly ToolCallOutcome[]> {
  const policy = await outputPolicyOf(options.bus, options.runId);
  const scoped = { ...options, outputPolicy: policy, batchSize: calls.length };
  const toolsByName = new Map(options.tools.map((tool) => [tool.name, tool]));
  const collected = new Map<string, ToolCallOutcome>();

  await Promise.all(
    planLanes(calls, options.kindOf ?? defaultToolKind).map(async (lane) => {
      for (const call of lane) {
        collected.set(call.callId, await runOne(scoped, toolsByName, call));
      }
    }),
  );

  return calls.flatMap((call) => {
    const outcome = collected.get(call.callId);
    return outcome === undefined ? [] : [outcome];
  });
}
