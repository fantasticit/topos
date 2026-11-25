/**
 * 一步：一次模型请求 + 它调用的工具（design D1）。
 *
 * 三件事在这里是**不可协商**的：
 *
 *  1. **模型历史严格由日志投影。** 请求的 `messages` 只能来自
 *     `assembler.assemble()`，它内部重新读盘投影并跑「模型可见即已记录」的校验。
 *     本文件没有任何一处往 `messages` 里拼东西——真要注入内容，先把它写成会话事件。
 *  2. **降级要留痕。** 流式降级、缓存降级由客户端如实回报，这里把它们写进会话日志；
 *     遥测那一半客户端已经发过了（design D2 要求两边都有）。
 *  3. **工具失败按三类分流。** 三类的处置必须不同，否则 fail-closed 会退化成
 *     模型收到错误后原地重试（见 `failure.ts` 的说明）。
 */
import type { ModelCallOutcome } from '../model/client.js';
import {
  isModelError,
  type InlineMedia,
  type ModelCallResult,
  type ModelDegradation,
} from '../model/types.js';
import type { ModelMessage, SessionEvent, ToolCallRecord } from '../session/types.js';
import { timeGuidanceEvent } from '../session/time-guidance.js';

import { AGENT_REQUEST } from './events.js';
import {
  FAILURE_GUIDANCE_THRESHOLDS,
  failureGuidanceEvent,
  type FailureBudgetKind,
} from '../session/failure-guidance.js';

import {
  DEFAULT_MAX_RUN_FIXED_FAILURES,
  DEFAULT_MAX_TRUNCATED_TOOL_STEPS,
  ESCALATED_OUTPUT_CEILING,
  ESCALATED_OUTPUT_FLOOR,
  OUTPUT_BUDGET_RAISED_CODE,
  OUTPUT_BUDGET_REJECTED_CODE,
  countsAgainstBudget,
  countsAgainstRetryBudget,
  isFatalFailure,
  isRunFixedFailure,
} from './failure.js';
import { resolveInlineMedia } from './inline-media.js';
import { dispatchToolCalls } from './pipeline.js';
import { toolOutputUsage } from './tool-output.js';
import {
  appendPresentedAssistantMessage,
  recoverToolPresentationReceipts,
} from './presentation-materialization.js';
import { isAborted, kindOf, note, toposErrorOf, type RunState } from './state.js';
import { advertiseExpansions, advertisedTools } from './tool-advertising.js';
import { shouldFinalize, toolSignal } from './time-budget.js';
import {
  prepareWorkingSet,
  contextFits,
  contextBudgetReport,
  prepareHistoryReceipts,
  historyForRequest,
  retryHistory,
} from './window.js';
import {
  DEGRADATION_NOTICE_CODES,
  UNKNOWN_STOP_NOTICE_CODE,
  type ToolCallOutcome,
} from './types.js';

export interface StepResult {
  /** 模型还欠着工具结果，同一轮次内应当继续下一步。 */
  readonly owesTools: boolean;
  /** 本次运行必须停下（模型调用失败、工具根本没能执行、失败预算耗尽或被中止）。 */
  readonly halted: boolean;
}

const STOPPED: StepResult = { owesTools: false, halted: true };

/**
 * 工具结果回给模型的形态：一条 `tool.result` 会话事件，随后由投影变成模型消息。
 *
 * 溢出的定位符与完整内容大小**必须落进结构化字段**：正文里那句 `locator=…` 是给
 * 模型看的自由文本，靠解析它来枚举「本会话产生过哪些对象」，等于把回读的白名单
 * 拴在一段措辞上——改一次文案当场失效，且不会有任何东西报错。
 *
 * **失败的分类同样只能落结构化字段**。`isError` 只说得出"错了"，而下一步完全取决于
 * 错在哪一类：`launch-failed` 属 `never-ran`（整轮终止，重试无意义），`command-failed`
 * 是命令真跑了并返回非零（模型该读着 stderr 继续干活）。这个码结果里本来就有，此前
 * 却在写事件时被丢掉了——实测日志里只剩「进程未能启动：… ENOENT」这句人话，
 * 要归因就只能去解析文案，而改一次文案所有归因当场失效。
 *
 * 三个字段都用「有才写」的形态而不是写 `undefined`：日志要逐字可重建，而
 * `undefined` 会在 JSON 序列化时被悄悄吃掉，重放回来的事件形状与写进去的不一致。
 */
function resultEventOf(outcome: ToolCallOutcome): SessionEvent {
  const { code, locator, bytes, attachments } = outcome.result;
  const approvalId = outcome.approval?.approvalId;
  return {
    type: 'tool.result',
    callId: outcome.callId,
    name: outcome.name,
    output: outcome.result.output,
    isError: !outcome.result.ok,
    at: outcome.startedAt,
    durationMs: outcome.durationMs,
    ...(code === undefined ? {} : { code }),
    ...(locator === undefined ? {} : { locator }),
    ...(bytes === undefined ? {} : { bytes }),
    ...(attachments === undefined ? {} : { attachments }),
    ...(approvalId === undefined ? {} : { approvalId }),
  };
}

/**
 * 死路刹车：**同一个「运行固定属性」失败码**撞满上限即终止（`failure.ts`）。
 *
 * 与失败预算是两把不同的尺子，各自答一个问题：预算问"失败了多少次"，这里问
 * "**再问一次**有没有可能得到别的答案"。少了后者，一个只读运行里模型换十几种写法
 * 去试同一件写不成的事，会一路烧到预算耗尽——12 次失败 = 12 次完整的模型请求，
 * 而答案在第一次就已经确定（实测事故，`failure.ts` 里记着形态）。
 *
 * **上限不做成配置项**：它不是一份可以按部署调紧调松的预算，而是一个"答案恒定"
 * 的判据。给它一个旋钮，第一个把它调到 100 的部署就等于把这道闸拆了。
 */
function deadEnd(state: RunState, outcomes: readonly ToolCallOutcome[]): string | undefined {
  for (const outcome of outcomes) {
    const code = outcome.result.code;
    if (!isRunFixedFailure(code) || code === undefined) {
      continue;
    }
    const seen = (state.runFixedFailures.get(code) ?? 0) + 1;
    state.runFixedFailures.set(code, seen);
    if (seen >= DEFAULT_MAX_RUN_FIXED_FAILURES) {
      return code;
    }
  }
  return undefined;
}

/**
 * 截断刹车（`failure.ts` 的 `DEFAULT_MAX_TRUNCATED_TOOL_STEPS` 写着判据为什么这么定）。
 *
 * **排在分流之后**：残缺的那几次调用照常以 `invalid-input` 结果落进日志，撞满时
 * 最后那一步也在历史里——排障时要看的正是它被截在哪。
 */
function truncatedTooOften(
  state: RunState,
  result: ModelCallResult,
  toolCalls: readonly ToolCallRecord[],
): boolean {
  const allTruncated =
    result.stopReason === 'max_output_tokens' &&
    toolCalls.every((call) => call.malformedInput !== undefined);
  state.truncatedToolSteps = allTruncated ? state.truncatedToolSteps + 1 : 0;
  if (state.truncatedToolSteps < DEFAULT_MAX_TRUNCATED_TOOL_STEPS) {
    return false;
  }
  state.failure = {
    code: 'TOOL_INPUT_TRUNCATED',
    message:
      `本次运行已中断：模型连续 ${state.truncatedToolSteps} 次发出的工具调用都没写完就被截断了，` +
      '每一次都已自动放大过输出上限，仍然装不下，继续重试只会重复同样的内容。' +
      '通常是单次输出上限太小，装不下它要写的那段内容。' +
      '请在「设置 → 模型」里调大这个模型档案的「最大输出长度」，或者让它分几次、每次写一部分，然后重新发起。',
    retryable: false,
  };
  return true;
}

/**
 * 按三类分流（design D3）。
 *
 * 注意顺序：**先把结果全部写进日志，再判断要不要终止**。反过来的话，
 * 那次让运行停下的工具调用就不会出现在历史里，而它恰恰是排障时最想看的一条。
 */
async function triage(state: RunState, outcomes: readonly ToolCallOutcome[]): Promise<boolean> {
  const recorded = outcomes.map(resultEventOf);
  await state.options.log.append(recorded);
  await note(state, 'topos.model.tool-output-budget', JSON.stringify(toolOutputUsage(outcomes)));
  state.toolOutcomes.push(...outcomes);
  if (outcomes.some((outcome) => outcome.outputBudgetExceeded)) {
    state.failure = {
      code: 'TOOL_OUTPUT_BUDGET_EXCEEDED',
      message:
        '工具结果已记录，但必要的结果信息超过可用上下文容量，请减少并行数量或增大模型窗口后继续。',
      retryable: false,
    };
    return true;
  }

  const impossible = outcomes.find((outcome) => isFatalFailure(outcome.failure));
  if (impossible !== undefined) {
    // 「命令从未执行」——把它当普通失败丢回给模型，模型只会原地重试同一条命令，
    // 而每一次都同样不可用。这里必须终止，重试没有任何意义。
    state.failure = {
      code: 'TOOL_EXECUTION_IMPOSSIBLE',
      message:
        `工具 ${impossible.name} 的调用 ${impossible.callId} 根本没有执行` +
        `（${impossible.result.code ?? '未分类'}）。这类失败重试无意义，本次运行到此为止。`,
      retryable: false,
    };
    return true;
  }

  /*
   * **死路判定排在失败预算之前。**
   *
   * 两者可能在同一步同时成立（上限撞满的那一次也计预算）。排在后面的话，同一件事会
   * 被报成"失败预算耗尽"——而那句话的下一步（去读工具最后几次的输出、把那件事解决掉）
   * 对一条答案恒定的路是错的建议。更准的那个码必须先说话。
   */
  const dead = deadEnd(state, outcomes);
  if (dead !== undefined) {
    state.failure = {
      code: 'TOOL_FAILURE_DEAD_END',
      message:
        `同一个失败码 ${dead} 已连续出现 ${DEFAULT_MAX_RUN_FIXED_FAILURES} 次。` +
        '它是本次运行的固定属性，与入参无关——更换路径、更换工具、更换写法都是同样的结果。' +
        '继续重试只会耗尽预算，本次运行到此为止。',
      retryable: false,
    };
    return true;
  }

  if (spendBudgets(state, outcomes)) {
    return true;
  }

  /*
   * **提醒排在预算判定之后**，不是之前：撞满时运行已经停了，那条提醒模型永远读不到，
   * 发它只会往日志里多塞一段没有任何读者的文本。
   */
  await guide(state);
  return false;
}

/**
 * 两份预算各自记账，任一撞满即终止。
 *
 * 两个计数器**不合并**：一条超时的命令与一条编译失败的命令在"重试价值"上差着一个
 * 数量级（`failure.ts` 那张分类表的表头），合并等于让前者按后者的松紧被刹住。
 *
 * ## 两条终止消息的**读者是用户，不是模型**
 *
 * 这一点错过一次，值得写在这里。`state.failure.message` 一路进 `run.finished`，两个
 * 组合根都直接上屏（命令行经视图层转成 detail，桌面端的通知字段作为 error 行进对话
 * 记录）。而它们此前写的是
 * 「去读最后几次调用的输出」「把这一点作为结论说出来」——那是对**模型**说的话；
 * 用户读到"把这一点作为结论说出来"只会困惑要说给谁。更糟的是超时那条一度把源文件名
 * 和"模型侧""部署封的顶"一并吐了出来。
 *
 * 因此这两条按 `control/rules/user-facing-copy.md` 的三段式写：**发生了什么 · 为什么 ·
 * 下一步做什么**，且第三段必须是用户此刻真能执行的动作。给模型的那一份在
 * `session/failure-guidance.ts`，两者读者不同、措辞不共用。
 *
 * **第三段只许写用户此刻真做得到的事。** 超时那条一度写着"或联系您的管理员调整命令
 * 执行的时间上限"——**那个上限没有任何人调得了**：两个组合根都不给命令工具传
 * `timeoutMs`，于是 `DEFAULT_TIMEOUT_MS` 既是默认值又是硬上限，没有配置键、没有环境
 * 变量、没有命令行开关、也没有设置界面（这一点本 change 自己的 `specs/topos-tools`
 * 就写着，而造那个旋钮的任务至今未做）。规则里点名的最糟形态正是"指向一个不存在的
 * 动作"，而上一版**刚把同一个动作从写给模型的正文里删掉**，理由一字不差。
 *
 * **同一层还有两条没改**：`TOOL_EXECUTION_IMPOSSIBLE` 与 `TOOL_FAILURE_DEAD_END`
 * 的消息里带着调用标识与失败码，也没有一段用户能执行的下一步。它们是存量，
 * 与失败预算这次的改动无关，**刻意不搭车改**（改文案要连同它的读者一起想清楚，
 * 而那两条的触发场景与这两条不同）。记在这里，别以为这一层已经整体过了那条规则。
 */
function spendBudgets(state: RunState, outcomes: readonly ToolCallOutcome[]): boolean {
  state.toolFailures += outcomes.filter((outcome) => countsAgainstBudget(outcome.failure)).length;
  if (state.toolFailures >= state.maxToolFailures) {
    state.failure = {
      code: 'TOOL_FAILURE_BUDGET_EXHAUSTED',
      message:
        `本次运行已中断：已有 ${state.toolFailures} 次工具调用执行后失败，` +
        `达到本次运行的上限 ${state.maxToolFailures}。` +
        '反复失败通常意味着所需的依赖尚未安装、权限不足，或目标文件与命令不存在。' +
        '请查看上方最近几次调用的输出以确认原因，修正后重新发起。',
      retryable: false,
    };
    return true;
  }

  state.retryableFailures += outcomes.filter((outcome) =>
    countsAgainstRetryBudget(outcome.failure),
  ).length;
  if (state.retryableFailures >= state.maxRetryableFailures) {
    state.failure = {
      code: 'TOOL_FAILURE_BUDGET_EXHAUSTED',
      message:
        `本次运行已中断：已有 ${state.retryableFailures} 次工具调用执行超时，` +
        `达到本次运行的上限 ${state.maxRetryableFailures}。` +
        '命令反复超过时间限制，通常是因为它们确实需要更长时间（例如安装依赖、编译），' +
        '或者进程已经无响应。' +
        '请查看上方的输出确认是哪些命令超时，缩小单次处理的范围后重新发起。',
      retryable: false,
    };
    return true;
  }
  return false;
}

/**
 * 最近几次失败的错误码，**从新到旧**，且**只取记在这一份预算上的**。
 *
 * ## 为什么必须按预算过滤
 *
 * 不过滤时实测落地过这样一段（生产配置，八次命令失败混一次超时）：
 *
 * > 本次运行的**超时预算**已用 12/24。最近几次失败的错误码依次是：
 * > timeout、**command-failed、command-failed**。……超时说的是这条路没跑完……
 *
 * 抬头说超时、证据里三分之二是命令失败、正文断言"这条路没跑完"——一段自相矛盾的
 * 模型可见上下文。**矛盾是提醒正文分叉之后才出现的**：分叉之前正文不声称失败性质，
 * 错码只是噪声；分叉之后正文明确说"超时说的是…"，错码就成了当场的反证。
 *
 * 三条：一条说不出"是不是同一堵墙"，多了则把提醒本身撑成一段要读的东西。
 */
function recentFailureCodes(state: RunState, budget: FailureBudgetKind): readonly string[] {
  const counts = budget === 'tool' ? countsAgainstBudget : countsAgainstRetryBudget;
  const codes: string[] = [];
  for (let i = state.toolOutcomes.length - 1; i >= 0 && codes.length < 3; i -= 1) {
    const outcome = state.toolOutcomes[i];
    const code = outcome?.result.code;
    if (code !== undefined && counts(outcome?.failure)) {
      codes.push(code);
    }
  }
  return codes;
}

/** 两份预算各自的现状。顺序固定，便于一步内两份都过线时的落盘顺序可预期。 */
function budgetsOf(state: RunState): readonly {
  readonly used: number;
  readonly limit: number;
  readonly budget: FailureBudgetKind;
}[] {
  return [
    { used: state.toolFailures, limit: state.maxToolFailures, budget: 'tool' },
    { used: state.retryableFailures, limit: state.maxRetryableFailures, budget: 'retryable' },
  ];
}

/**
 * **失败压力过线时，把预算这件事告诉模型**（`session/failure-guidance.ts`）。
 *
 * 失败预算此前是一道对模型完全不透明的闸：它不知道有计数器在走，于是"换个写法再试
 * 一次"在每一步的局部看来都划算，直到运行被急停。这里把闸的位置说出来，让它有机会
 * 自己改变行为——而不是多给它几十次原地打转的额度。
 *
 * ## 两份预算**各判各的**，不比谁压力大
 *
 * 中间有一版是"挑压力最大的那一份发"，它会把一整份预算吞掉：当时的注释写着
 * "另一份不会丢，下一步压力仍在就轮到它"——而轮到它的条件不是"压力仍在"，
 * 是"比例严格压过对方"，一份永远排第二的预算跨了两档也一个字发不出来。
 *
 * **在生产配置下实测**（`200` / `24`，两个组合根共用；每 N 次调用一次超时，跑满轮数）：
 *
 * | 超时密度 | 终局主预算 | 落地的提醒 |
 * | --- | --- | --- |
 * | 1/20 · 1/12 · 1/10 | 200/200（撞满） | 主预算两档都发了 |
 * | 1/9 | 192/200 | 四条全发 |
 * | 1/8 | 168/200 | 只有超时那份的两档 |
 * | 1/7 | 144/200 | 只有超时那份的两档 |
 *
 * 也就是说**吞没的门槛在 1/8 上下**，不是"只要有零星超时"；上界由算术给死——
 * 平局归主预算，而超时那份最多走到 23（24 即撞满），`23 × 200 = 4600`，
 * 于是 `tool.used ≤ 191` 时才压得住它，**191/200（95.5%）是上界且可达**。
 *
 * 这段数字**自己错过一轮**：先前写的是"只要有零星超时……192/200（96%）从头到尾
 * 没被提过一个字"，两句都假——1/9 及更稀疏时主预算两档一条不少，而 192 恰是平局
 * 归主预算、**一定会说话**的那个值（`192 × 24 = 4608 > 4600`）。
 *
 * 与共用游标那个 bug 成因不同、症状同构：**一份预算的告急被结构性吞掉**，
 * 而 D8 的整条论证就是"刹车必须对被它刹住的那一方可见"。
 *
 * 各判各的之后就没有"排第二"这回事了。代价是一步内两份同时首次过线会落两条——
 * 两条说的都是"停下来诊断"，只是针对不同的预算，不矛盾；且一次运行的总量仍封顶在
 * **两档 × 两份 = 4 条**。
 *
 * ## 每一份内部仍然"只发已跨过的最高档"
 *
 * 一步可能一次跨过多档（一步里并行调用全失败）。补发中间那几档等于让模型同时读到
 * "停下来诊断"与"来不及了，交付吧"两条**相反**的指令。
 */
async function guide(state: RunState): Promise<void> {
  for (const budget of budgetsOf(state)) {
    const sent = state.guidanceLevels[budget.budget];
    let level = sent;
    while (
      level < FAILURE_GUIDANCE_THRESHOLDS.length &&
      budget.used >= budget.limit * (FAILURE_GUIDANCE_THRESHOLDS[level] ?? 1)
    ) {
      level += 1;
    }
    if (level === sent) {
      continue;
    }
    state.guidanceLevels[budget.budget] = level;
    await state.options.log.append([
      failureGuidanceEvent({
        runId: state.options.runId,
        used: budget.used,
        limit: budget.limit,
        budget: budget.budget,
        level: level - 1,
        recentCodes: recentFailureCodes(state, budget.budget),
      }),
    ]);
  }
}

/**
 * 文本段收尾（协议增补一）。
 *
 * **收尾点就是"模型请求返回"这一刻**，不是"下一个工具开始"、更不是"运行收尾"：
 * 一次请求的文本在结果返回之后不会再增长，此时说它结束是确定的事实，而后两者
 * 都要求"再等一件别的事发生"，那件事可能永远不来（模型说完就收摊时没有下一个工具）。
 *
 * 由循环层发而不是模型客户端发：客户端只认识"一次调用"，认不出这次调用之后
 * 循环还会不会接着说话；而**段的边界是循环的概念**。
 *
 * 空文本不发：空段没有呈现价值，多发一条只是噪声。
 *
 * **请求失败或被中止时不发**：那时压根没有"结果"，也就无从说某一段收尾了。
 * 半途而废的段由 `run.finished` 兜底清空——这是全流程唯一仍要等后续事件的角落，
 * 而它天然是终点，等不到"下一件事"的风险不存在。
 */
function endTextSegments(state: RunState, result: ModelCallResult): void {
  const emit = state.options.events;
  if (emit === undefined) {
    return;
  }
  const messageId = result.messageId;
  for (const [channel, text] of [
    ['answer', result.text],
    ['reasoning', result.reasoning],
  ] as const) {
    if (text === '') {
      continue;
    }
    try {
      emit(
        messageId === undefined
          ? { type: 'message.end', channel }
          : { type: 'message.end', channel, messageId },
      );
    } catch {
      // 与 `run.ts` 的 `guardedSink` 同一条规矩：观察性事件的出口抛错，
      // 不该把一次本来跑得好好的运行判成失败。
    }
  }
}

/** 降级留痕：日志侧的那一半（遥测侧在 `model/client.ts`）。 */
async function noteDegradations(
  state: RunState,
  degradations: readonly ModelDegradation[],
): Promise<void> {
  for (const degradation of degradations) {
    await note(
      state,
      DEGRADATION_NOTICE_CODES[degradation.kind],
      degradation.code === undefined
        ? degradation.message
        : `${degradation.message}（触发码 ${degradation.code}）`,
    );
  }
}

/**
 * 认不出的终止原因留痕：日志侧那一半（宿主可见的通知在 `run.ts` 收尾时发）。
 *
 * **每一步都记，而不是只记最后一步**：一次运行里可能有若干步都撞上它，
 * 而终态只留得下最后一个。排查「这个端点到底回了些什么」要看的是全部。
 */
async function noteUnknownStopReason(state: RunState, result: ModelCallResult): Promise<void> {
  if (result.stopReason !== 'unknown') {
    return;
  }
  await note(
    state,
    UNKNOWN_STOP_NOTICE_CODE,
    `端点回了一个本端不认识的终止原因：「${result.rawStopReason ?? ''}」。` +
      '本次调用照常收下——模型已经答完，不因认不出这个值就把整轮判成失败。',
  );
}

/**
 * 「请求即将发出」的拦截点。**派发在装配之后**——那时候手里的才是本步真正要发的
 * 那一份，而这正是它与 `agent/pre-step` 分家的全部理由（见 `events.ts` 文件头）。
 *
 * 派发本身**绝不许把一次请求赔进去**：这条链上挂的是观察者（用量估算一类），
 * 它们炸了最多让人少看一眼数字，而让整轮运行陪葬是凭空多出来的损失。
 * 与 `guardedSink` 同一条规矩。
 */
async function announceRequest(state: RunState, messages: readonly ModelMessage[]): Promise<void> {
  if (state.options.bus === undefined) {
    return;
  }
  try {
    await state.options.bus.run(
      AGENT_REQUEST,
      {
        runId: state.options.runId,
        sessionId: state.options.log.sessionId,
        messages,
        budget: contextBudgetReport(state, messages),
      },
      async () => {},
    );
  } catch {
    // 观察者自己抛了。运行照常——它们没有否决权，出错更没有。
  }
}

/**
 * 这一次请求端点实际吃下的输入量。**缓存命中与写入都算**：它们是同一份提示词里被
 * 另行计价的那几段，不是提示词之外的东西——只数 `inputTokens` 会把一个缓存命中率
 * 九成的百万级请求报成十万。
 */
function requestInputTokens(result: ModelCallResult): number {
  const { usage } = result;
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

/** 主模型接受图像时，历史里图像块的字节；否则不给（请求装配据此丢弃图像块）。 */
async function inlineMediaOf(
  state: RunState,
  messages: readonly ModelMessage[],
): Promise<Readonly<Record<string, InlineMedia>> | undefined> {
  const context = state.options.toolContext;
  if (context?.imageInput !== true) {
    return undefined;
  }
  const media = await resolveInlineMedia(messages, context.blobs, {
    budgetBytes: state.options.inlineImageBudgetBytes,
    cache: state.inlineMedia,
  });
  return Object.keys(media).length === 0 ? undefined : media;
}

async function callModel(
  state: RunState,
  messages: readonly ModelMessage[],
  maxOutputTokens: number | undefined,
  finalizing = false,
): Promise<ModelCallOutcome> {
  const inlineMedia = await inlineMediaOf(state, messages);
  return state.options.model.call(
    {
      model: state.options.modelName,
      messages,
      ...(inlineMedia === undefined ? {} : { inlineMedia }),
      ...(finalizing || state.toolSchemas.length === 0 ? {} : { tools: state.toolSchemas }),
      ...(state.options.metadata === undefined ? {} : { metadata: state.options.metadata }),
      ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      ...(state.options.temperature === undefined
        ? {}
        : { temperature: state.options.temperature }),
      ...(state.options.topP === undefined ? {} : { topP: state.options.topP }),
      ...(state.options.thinking === undefined ? {} : { thinking: state.options.thinking }),
    },
    {
      signal: state.options.signal,
      usage: state.usage,
      trimHistory: (history) => retryHistory(state, history),
    },
  );
}

/** 这一步的输出是不是"工具调用写到一半被输出上限截断"。 */
function truncatedToolCall(result: ModelCallResult): boolean {
  return (
    result.stopReason === 'max_output_tokens' &&
    result.toolCalls.some((call) => call.malformedInput !== undefined)
  );
}

/**
 * 截断之后重来一次用多大的输出上限。**`undefined` 即没有更大的可给**。
 *
 * 以"这次实际写到了多少"为底：截断发生在端点的上限处，因此实测输出量就是那个上限
 * （没配时是端点的缺省值，而那个值本端无从得知——这是唯一可靠的读数）。翻倍，
 * 至少给到 `ESCALATED_OUTPUT_FLOOR`，封顶 `ESCALATED_OUTPUT_CEILING`。
 *
 * **端点没报输出量时不放大**：不知道上一次停在哪，给一个固定值可能比端点的缺省还小，
 * 那是把一次截断变成一次更早的截断。
 */
function escalatedOutputBudget(
  configured: number | undefined,
  result: ModelCallResult,
): number | undefined {
  const reached = Math.max(result.usage.outputTokens, configured ?? 0);
  if (reached === 0) {
    return undefined;
  }
  const target = Math.min(Math.max(reached * 2, ESCALATED_OUTPUT_FLOOR), ESCALATED_OUTPUT_CEILING);
  return target > reached ? target : undefined;
}

function emitNotice(state: RunState, code: string, message: string): void {
  try {
    state.options.events?.({ type: 'notice', level: 'warn', code, message });
  } catch {
    // 观察性事件的出口抛错，不该把一次本来跑得好好的运行判成失败。
  }
}

/**
 * **截断的根治在这里**：工具调用写到一半撞了输出上限，就放大上限把这一步重新生成一次。
 *
 * ## 为什么不是把半截调用交给模型、让它"改小"
 *
 * 那是第一版的做法，而它把一个**配置问题**甩给了模型：模型的输出上限没变，它能做的
 * 只有删减内容或拆分调用。拆分做得到时还好，做不到时（要写的文件本来就这么大）它就
 * 先说一句"现在写入完整文件："、发出同样长的调用、在同一个位置再断一次——用户看到的
 * 是模型反复说同一句话。放大上限是端点这一侧的事，本来就该由运行时来做。
 *
 * ## 被截断的那一次不进会话日志
 *
 * 重来的那一次是同一个请求的另一份回答，模型下一步看到的历史里只有成功的那一份。
 * 半截调用若留在历史里，模型会读到自己"说过"一段没写完的话。两次的用量都记账——
 * token 真的烧了两次。界面上被截断的那段文字先冻结，再发一条通知说明为什么又说了一遍。
 *
 * ## 端点不认这个上限
 *
 * 放大后的值可能超过模型本身的最大输出，端点会直接拒绝。此时**退回原来那一次的结果**，
 * 照旧走"入参没写完"那条回话——这一步不能因为一次尝试性的放大而失败。
 */
async function escalateTruncation(
  state: RunState,
  messages: readonly ModelMessage[],
  first: ModelCallOutcome,
): Promise<{ readonly outcome: ModelCallOutcome; readonly frozen: boolean }> {
  const budget = truncatedToolCall(first.result)
    ? escalatedOutputBudget(state.options.maxOutputTokens, first.result)
    : undefined;
  if (budget === undefined) {
    return { outcome: first, frozen: false };
  }
  endTextSegments(state, first.result);
  emitNotice(
    state,
    OUTPUT_BUDGET_RAISED_CODE,
    `模型写工具调用时撞上了输出上限（本次写到 ${first.result.usage.outputTokens} token），` +
      `调用没写完。已把这一步的输出上限放大到 ${budget} token 重新生成；上面没写完的那一段不会写入对话记录。`,
  );
  await note(
    state,
    OUTPUT_BUDGET_RAISED_CODE,
    `工具调用被输出上限截断（${first.result.usage.outputTokens} token），本步以 ${budget} token 的上限重新生成。`,
  );
  try {
    return { outcome: await callModel(state, messages, budget), frozen: false };
  } catch (error: unknown) {
    if (isModelError(error, 'MODEL_ABORTED') || isAborted(state)) {
      throw error;
    }
    emitNotice(
      state,
      OUTPUT_BUDGET_REJECTED_CODE,
      `端点没有接受 ${budget} token 的输出上限（${error instanceof Error ? error.message : String(error)}），` +
        '这一步按原来被截断的结果继续，模型会被告知把调用改小。',
    );
    // 那几段在放大之前已经冻结过了，告诉调用方不要冻第二次。
    return { outcome: first, frozen: true };
  }
}

export async function runStep(state: RunState): Promise<StepResult> {
  await recoverToolPresentationReceipts(state);
  const finalizing = shouldFinalize(state);
  if (finalizing) {
    await state.options.log.append([timeGuidanceEvent(state.options.runId)]);
    state.options.model.cache?.rebase();
    state.finalizedForBudget = true;
  }
  await prepareHistoryReceipts(state);
  await prepareWorkingSet(state);
  const request = await state.assembler.assemble();
  if (!(await contextFits(state, request.messages))) {
    return STOPPED;
  }
  const messages = await historyForRequest(state, request.messages);
  await announceRequest(state, messages);

  const now = state.options.now ?? Date.now;
  const modelStartedAt = now();
  let outcome;
  let frozen = false;
  try {
    const first = await callModel(state, messages, state.options.maxOutputTokens, finalizing);
    ({ outcome, frozen } = finalizing
      ? { outcome: first, frozen: false }
      : await escalateTruncation(state, messages, first));
  } catch (error: unknown) {
    // 中止不是失败：它有自己的终态，混进 error 会让宿主对一次用户主动停止的运行报警。
    if (isModelError(error, 'MODEL_ABORTED') || isAborted(state)) {
      state.interrupted = true;
      return STOPPED;
    }
    state.failure = toposErrorOf(error, 'MODEL_CALL_FAILED');
    return STOPPED;
  }

  state.steps += 1;
  state.peakInputTokens = Math.max(state.peakInputTokens, requestInputTokens(outcome.result));
  state.stopReason = outcome.result.stopReason;
  state.rawStopReason = outcome.result.rawStopReason;
  // 紧挨着请求返回发：中间插任何 await，界面就会多等一个事件循环才敢冻结。
  if (!frozen) {
    endTextSegments(state, outcome.result);
  }
  await noteDegradations(state, outcome.degradations);
  if (
    state.options.contextWindowTokens !== undefined &&
    outcome.degradations.some(({ kind }) => kind === 'history')
  ) {
    state.options.model.cache?.rebase();
  }
  await noteUnknownStopReason(state, outcome.result);

  const toolCalls: readonly ToolCallRecord[] = outcome.result.toolCalls;
  if (finalizing && toolCalls.length > 0) {
    state.failure = {
      code: 'RUN_BUDGET_EXHAUSTED',
      message: '运行时间预算已耗尽，未能完成最后一次答复。',
      retryable: false,
    };
    return STOPPED;
  }
  const modelDurationMs = now() - modelStartedAt;
  const message: SessionEvent = {
    type: 'assistant.message',
    at: modelStartedAt,
    durationMs: modelDurationMs,
    ...(outcome.result.reasoning === '' ? {} : { reasoning: outcome.result.reasoning }),
    ...(outcome.result.text === '' ? {} : { text: outcome.result.text }),
    ...(toolCalls.length === 0 ? {} : { toolCalls }),
  };
  await appendPresentedAssistantMessage(state, message, toolCalls);

  if (toolCalls.length === 0) {
    return { owesTools: false, halted: false };
  }

  const executed = await dispatchToolCalls(toolCalls, {
    contextWindowTokens: state.options.contextWindowTokens,
    runId: state.options.runId,
    tools: advertisedTools(state),
    ...(state.options.toolDeferral === undefined
      ? {}
      : { unavailable: state.options.toolDeferral.refusal }),
    context: state.options.toolContext,
    events: state.options.events,
    bus: state.options.bus,
    gate: state.options.gate,
    signal: toolSignal(state),
    kindOf: kindOf(state),
    now: state.options.now,
  });

  const halted =
    (await triage(state, executed)) || truncatedTooOften(state, outcome.result, toolCalls);
  if (!halted) {
    // 结果已落日志之后才展开：日志里的顺序因此是 tool.result → run.tools → 下一步的 assistant.message。
    await advertiseExpansions(state, toolCalls, executed);
  }
  return { owesTools: !halted, halted };
}
