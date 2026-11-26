/**
 * 失败归因的**判定那一半**（`topos-observability` design D6、§7）。
 *
 * 回答一个问题：**这次运行为什么停了**。输入是会话日志里已经落盘的两样东西——
 * `run.settled`（终态、运行错误码、是谁掐的）与 `tool.result.code`（结构化的工具
 * 失败码）——输出是一个**根因码**，不是一句话。措辞在 `attribution-report.ts`。
 *
 * ## 一个字的文案都不读
 *
 * 现场是这样的：某工作区的沙箱根目录不在盘上 → 子进程 cwd 不存在 → Node 报
 * `spawn /usr/bin/env ENOENT`。**那句错误信息在说「这台机器没有 env 命令」，而那个
 * 文件明明在**；照着它排障的人会去查 PATH。真正说得清的是那个结构化的码
 * （`launch-failed`），它一个字的中文都不含，也因此改文案改不坏它。
 *
 * 所以本模块**不碰** `session.notice.message`、不碰 `tool.result.output`。这不是
 * 洁癖：本仓有 `topos/no-presentation-assertion` 明令禁止拿文案当判据，而文案是会改的。
 *
 * ## 分类不在这里重算
 *
 * 「`launch-failed` 属于 `never-ran`、因此整轮必须终止」这条判断**已经由循环做过**
 * （`@topos/core` 的 `loop/failure.ts` 那张 `TOOL_FAILURE_CLASSIFICATION`），并且它的
 * 结论就落在日志里：循环选了 `TOOL_EXECUTION_IMPOSSIBLE` 这个运行错误码，而那个码的
 * 定义就是「有工具根本没能执行」。本模块因此**读那个事实**，不照 `ToolErrorCode` 再写
 * 一张分类表——同一个判断两处各写一份的下场是同一台机器上两个客户端给出不同结论，
 * 而那种分叉不会有人发现（原话在 `@topos/core` 的 `node/command-capability.ts`：
 * 「判定在这里，措辞在宿主」；宿主的 `sandbox-remedy.ts` 是同一条切法的先例）。
 *
 * 工具码在这里只作**证据**：`TOOL_EXECUTION_IMPOSSIBLE` 只可能由一个 never-ran 的码
 * 引发，本模块据此把它细化成一句更有用的话（是没有沙箱后端，还是工作目录不在盘上），
 * 而**细化不到就退回笼统那一档**，绝不猜。
 *
 * ## 零 Node 依赖
 *
 * 归因只读日志、不碰 IO，因此住在裸包名这一半——诊断页跑在 webview 里，那里没有
 * `spawn` 也没有文件系统。非相对导入一律 `import type`，值导入会把整个 core 运行时
 * 拖进 webview 的产物（`test/package/no-node-dependency.test.ts` 守着）。
 */
import type {
  LOOP_ERROR_CODES,
  TOOL_FAILURE_CLASSIFICATION,
  ToolErrorCode,
  ToolFailureClass,
} from '@topos/core';
import type { RunStatus } from '@topos/core/protocol';

/**
 * 循环层错误码的**类型**，从 core 那张清单反推。
 *
 * 写成 `typeof LOOP_ERROR_CODES` 而不是在本包重抄一遍字符串：core 那边新增一个码时，
 * 下面那张登记表会**编译当场红**。而 `import type` 保证这行在编译后整句消失，
 * 一个字节的 core 运行时都不会进 webview。
 */
type LoopErrorCode = (typeof LOOP_ERROR_CODES)[number];

/**
 * never-ran 那一族的**类型**，同样从 core 那张分类表反推（`loop/failure.ts` 用
 * `satisfies` 把字面量留住，就是为了这一行推得出来）。
 *
 * 这不是分类表的第二份：它没有回答「哪个码属于哪一类」，那个答案整个来自 core，
 * 这里只是把它**读成一个类型**。代价是 core 那边改回类型标注就会让这里塌成 `never`，
 * 而那时下面那张表会编译当场红——正是想要的反应。
 */
type NeverRanToolErrorCode = {
  [K in ToolErrorCode]: (typeof TOOL_FAILURE_CLASSIFICATION)[K] extends 'never-ran' ? K : never;
}[ToolErrorCode];

/**
 * 根因清单。**每一类对应一条互不相干的下一步**——「本机没有沙箱后端」要去装一个，
 * 「策略是不受限模式」要去改策略，「工作目录不在盘上」要去看那个目录。
 * 合并成一句"沙箱有问题"是最省事也最没用的做法。
 */
export const FAILURE_CAUSES = [
  /** 本机没有可用的沙箱后端。下一步按平台分叉，由宿主的 `sandboxRemedyOf` 给。 */
  'sandbox-unavailable',
  /** 策略是不受限模式，工具拒绝把绕过做成自己的一种模式。 */
  'sandbox-not-confinable',
  /** 后端能用，但强制完整性达不到调用方要的边界。 */
  'sandbox-enforcement-insufficient',
  /** 沙箱运行器自己没起来。 */
  'sandbox-runner-failure',
  /** 进程根本没启动。**今天真实撞到的那次**：沙箱根不在盘上 → cwd 不存在 → ENOENT。 */
  'tool-launch-failed',
  /** 审批后重新解析的真实目标改变，旧授权不能用于新目标。 */
  'approval-target-changed',
  /** 有工具根本没能执行，但具体是哪一种说不出来（工具码缺席或本端不认识）。 */
  'tool-execution-impossible',
  /** 反复执行失败，失败预算耗尽。 */
  'tool-failure-budget-exhausted',
  /**
   * 同一条**答案恒定**的路反复撞，判为死路（只读运行里反复试写是它的典型形态）。
   *
   * 与上一档**必须分开**：那一档的下一步是"去读工具最后几次的输出、把那件事解决掉"，
   * 而这一档读多少遍输出都没用——路本身是死的，要么换一件事做，要么由人把这次运行的
   * 配置改掉。同一句建议对其中一半的情形是错的。
   */
  'tool-dead-end',
  /** 工具入参连续几步都没写完就被截断：单次输出装不下它要写的那段内容。 */
  'tool-input-truncated',
  /** 工具结果的必要信息超过可用上下文容量。 */
  'tool-output-budget-exceeded',
  /** 模型调用最终失败（重试与降级都用尽）。 */
  'model-call-failed',
  /** 被掐了。**中止不算失败**，但用户看到的同样是"整轮停了"，得说得出是谁掐的。 */
  'interrupted',
  /** 轮数预算用尽。 */
  'max-turns-exhausted',
  /** 输出被截断。 */
  'output-truncated',
  /** 端点回了一个本端不认识的终止原因（协议里的第六态）。 */
  'unrecognized-stop-reason',
  /** 运行错误码不在本端的词汇表里。**如实说认不出，不猜。** */
  'unrecognized-run-error',
  /** 失败了却一个错误码都没落下（老日志，或收场记录写漏了一半）。 */
  'unrecorded-run-error',
] as const;

export type FailureCause = (typeof FAILURE_CAUSES)[number];

/**
 * 一次运行的收场事实。**只吃已经拆好的这几样**，不吃日志、不吃路径、不吃句柄——
 * 宿主拿 `inspectRun` 的 `RunDetail` 也能直接喂进来，不必再走一遍日志。
 */
export interface RunFailureInput {
  readonly runId?: string;
  readonly status: RunStatus;
  /** `run.settled.errorCode`，原样。类型是 `string` 而非枚举：日志里真会有认不出的码。 */
  readonly errorCode?: string;
  readonly interruptedBy?: string;
  /** 这次运行里失败的工具结果的码，**按发生顺序**。 */
  readonly toolErrorCodes?: readonly string[];
  readonly at?: number;
}

/**
 * 归因结论。**全是码，一个字的文案都没有**（`inspect.ts` 里 `RUN_INSPECT_ISSUES`
 * 同一条规矩：报码不报文案，措辞留给宿主）。
 *
 * 认不出的东西一律**原样带回去**：少了它，宿主除了重跑一遍别无排查手段。
 */
export interface RunFailureAttribution {
  readonly runId?: string;
  readonly cause: FailureCause;
  /**
   * 循环**已经落下**的分类，不是本包算的。
   *
   * 只有日志自己说得出时才有：`TOOL_EXECUTION_IMPOSSIBLE` 这个码的定义就是
   * 「有工具根本没能执行」，也就是 `never-ran`。别的收场方式说不出工具属于哪一类，
   * 那就**字段缺席**，而不是填一个看着合理的值。
   */
  readonly failureClass?: ToolFailureClass;
  /** 日志里那个运行错误码，原样。 */
  readonly runErrorCode?: string;
  /** 定这个根因所依据的那个工具错误码，原样。 */
  readonly toolErrorCode?: string;
  readonly interruptedBy?: string;
  readonly at?: number;
}

/** 终态自己就说得出的根因；`by-error-code` 表示还得看运行错误码。 */
type StatusVerdict = 'ok' | 'by-error-code' | FailureCause;

/**
 * 终态 → 根因。写成 `Record<RunStatus, …>`：协议加第七态而这里忘了登记，编译当场红。
 *
 * `ok` 之外的**五态各有各的后续处理，不得合并**（`isSuccessfulRun` 的原话）：
 * `max_turns` 要调预算，`truncated` 要缩输入，`unknown_stop` 是端点说了句本端听不懂的话
 * ——三条毫不相干。
 */
const BY_STATUS: Readonly<Record<RunStatus, StatusVerdict>> = {
  ok: 'ok',
  error: 'by-error-code',
  interrupted: 'interrupted',
  max_turns: 'max-turns-exhausted',
  truncated: 'output-truncated',
  unknown_stop: 'unrecognized-stop-reason',
};

/**
 * 运行错误码 → 根因。`by-tool-code` 那一档要再看工具码才说得出话。
 *
 * 同样写成 `Record<LoopErrorCode, …>`：core 新增一个循环错误码而这里没登记，编译当场红。
 */
const BY_RUN_ERROR: Readonly<Record<LoopErrorCode, FailureCause | 'by-tool-code'>> = {
  TOOL_EXECUTION_IMPOSSIBLE: 'by-tool-code',
  TOOL_FAILURE_BUDGET_EXHAUSTED: 'tool-failure-budget-exhausted',
  TOOL_FAILURE_DEAD_END: 'tool-dead-end',
  TOOL_INPUT_TRUNCATED: 'tool-input-truncated',
  TOOL_OUTPUT_BUDGET_EXCEEDED: 'tool-output-budget-exceeded',
  MODEL_CALL_FAILED: 'model-call-failed',
  RUN_ABORTED: 'interrupted',
};

/**
 * never-ran 那一档的**细化**表。
 *
 * 它不是 `TOOL_FAILURE_CLASSIFICATION` 的第二份：那张表回答「这个码属于哪一类」，
 * 这张表回答「既然循环已经说了是 never-ran，那这一条该让用户去看哪儿」。
 *
 * **全量 `Record`，不许写成 `Partial`。** 曾经是 `Partial`，理由写的是「只登记有独立
 * 下一步的那几个码」——但登记的恰好就是全部，那份自由度一次都没被用到，代价却是真的：
 * core 加第六个 never-ran 码时这里不会红，那一条会静默落进笼统那一档，
 * 而用户读到的是一句正确却什么都没说的话。
 */
const NEVER_RAN_CAUSES: Readonly<Record<NeverRanToolErrorCode, FailureCause>> = {
  'sandbox-unavailable': 'sandbox-unavailable',
  'sandbox-mode-not-confinable': 'sandbox-not-confinable',
  'enforcement-insufficient': 'sandbox-enforcement-insufficient',
  'sandbox-runner-failure': 'sandbox-runner-failure',
  'launch-failed': 'tool-launch-failed',
  'approval-target-changed': 'approval-target-changed',
};

type CauseVerdict = Pick<
  RunFailureAttribution,
  'cause' | 'failureClass' | 'runErrorCode' | 'toolErrorCode'
>;

/**
 * 从工具码里挑出**让整轮停下来的那一个**。
 *
 * 挑的是「第一个属于 never-ran 家族的」而不是「最后一条失败结果」：一次运行里
 * 完全可能既有「命令跑了但非零退出」又有「进程根本没起来」，而循环只会因为后者终止
 * （`TOOL_EXECUTION_IMPOSSIBLE` 只可能由 never-ran 引发）。指向一个与终止无关的原因，
 * 是那种看着毫无破绽的错误。
 *
 * ## 一个都认不出时，宁可什么都不说
 *
 * 喂进来的是这一段**所有**失败工具码，`command-failed` / `timeout` 这些
 * `ran-and-failed` 的也在里面。因此「随便挑一个带出去」正是上面那句话说的那种错误：
 * 它会被措辞那一半印成「收到的是 command-failed」，摆在"这就是原因"的位置上，
 * 而那个码与整轮终止毫无关系。
 *
 * 那能不能只排掉已知的 `ran-and-failed`？**排不掉**：本包够不到 core 那张分类表的
 * 运行时值（裸包名这一半只许 `import type`），剩下的码里哪个是新版本写的 never-ran、
 * 哪个是普通失败，本端答不出。答不出就别答——`tool-execution-impossible` 那一档的
 * 措辞本来就写着"本端说不出具体是哪一种"，缺一个码与那句话是一致的。
 */
function neverRanCauseOf(codes: readonly string[]): CauseVerdict {
  const culprit = codes.find((code): code is NeverRanToolErrorCode =>
    Object.hasOwn(NEVER_RAN_CAUSES, code),
  );
  return culprit === undefined
    ? { cause: 'tool-execution-impossible' }
    : { cause: NEVER_RAN_CAUSES[culprit], toolErrorCode: culprit };
}

function fromRunErrorCode(input: RunFailureInput): CauseVerdict {
  const code = input.errorCode;
  if (code === undefined) {
    return { cause: 'unrecorded-run-error' };
  }
  const mapped = BY_RUN_ERROR[code as LoopErrorCode];
  if (mapped === undefined) {
    return { cause: 'unrecognized-run-error', runErrorCode: code };
  }
  if (mapped !== 'by-tool-code') {
    return { cause: mapped, runErrorCode: code };
  }
  return {
    runErrorCode: code,
    // 循环选了这个码，也就等于它已经判过 never-ran。这一行是**读**那个判定，不是重算。
    failureClass: 'never-ran',
    ...neverRanCauseOf(input.toolErrorCodes ?? []),
  };
}

/**
 * 给一次运行定根因。成功的运行没有根因可言（返回 `undefined`）。
 */
export function attributeRunFailure(input: RunFailureInput): RunFailureAttribution | undefined {
  const verdict = BY_STATUS[input.status];
  if (verdict === 'ok') {
    return undefined;
  }
  const base = {
    ...(input.runId === undefined ? {} : { runId: input.runId }),
    ...(input.interruptedBy === undefined ? {} : { interruptedBy: input.interruptedBy }),
    ...(input.at === undefined ? {} : { at: input.at }),
  };
  return verdict === 'by-error-code'
    ? { ...base, ...fromRunErrorCode(input) }
    : { ...base, cause: verdict };
}

/*
 * 这里曾经还有一个自己扫一遍会话事件的 `attributeSessionFailures`，**已删**：它的分段
 * 比 `inspectRun` 弱（不识别同一 `runId` 重开与两次运行交错），因此唯一可能的消费者
 * 按设计拒绝了它，全仓零产线调用者。要从一份日志出发，走 core 的 `inspectRun` 划段，
 * 再把 `RunDetail` 喂给上面的 `attributeRunFailure`。缘由记在
 * `openspec/changes/topos-observability/tasks.md` 的「已知口子」。
 */
