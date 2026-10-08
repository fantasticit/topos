/**
 * 协议事件 → 视图事件。**全包唯一一处认识两边的地方。**
 *
 * 把它单独拎出来，是为了让 `.eslintrc.cjs` 那条「渲染层不得 import `@topos/core`」
 * 有一个合法落点：翻译必须存在，但它属于协议消费路径，不属于渲染。
 *
 * 此前记在这里的两个协议缺口（没有"消息结束"事件、没有工具进度事件）**已由协议增补填上**，
 * 翻译层因此多了两条直译分支。协议次版本 6 又增补了产物发布与取代两个事件，
 * 再往后 `context.pressure` 同样加分支——**加分支，不是把类型放宽**：逃生舱那一支仍旧只接
 * `$unknown` 这个保留字面量，于是下一次增补照样会在编译期把每一处漏改点名出来。
 * 反过来，若把 `default` 的入参放宽成"任何带 type 的东西"，报警会消失，
 * 而下一个新事件会安静地退回一行通用提示，没有任何人会发现。
 * 第三条（`run.started` 不带运行标识）也已补上字段，
 * 但**必须按可能缺省处理**：增补之前版本发出的帧不带它，而解码器刻意不从帧头补齐——
 * 补齐会破坏「已知事件对象原样转发」这条更根本的性质。
 */
import { isSuccessfulRun, toolPresentationReceiptOf, toolSubjectOf } from '@topos/core/protocol';
import type {
  AgentEvent,
  RunStatus,
  SubagentReportEvent,
  SubagentStatusEvent,
  SubagentTerminalStatus,
  ToolKind,
  ToolStatus,
  UnknownAgentEvent,
  Usage,
} from '@topos/core/protocol';

import { formatBytes } from '../render/artifact.js';
import { extensionNoteOf } from './extension-display.js';
import { TOOL_CATEGORIES, TOOL_OUTCOMES } from '../render/types.js';
import type {
  RunOutcome,
  RunSummary,
  ToolCategory,
  ToolOutcome,
  ViewChannel,
  ViewEvent,
} from '../render/types.js';

function unknownEventView(
  event: UnknownAgentEvent,
  runId: string | undefined,
): ViewEvent | undefined {
  const receipt = toolPresentationReceiptOf(event);
  if (receipt !== undefined) {
    // 实时运行的帧信封是归属权威；内层快照只为持久回放补位。
    if (runId !== undefined && receipt.runId !== undefined && receipt.runId !== runId) {
      return undefined;
    }
    const receiptRunId = runId ?? receipt.runId;
    const { summary, ...identity } = receipt.uiPresentation;
    return {
      kind: 'tool-presentation',
      ...(receiptRunId === undefined ? {} : { runId: receiptRunId }),
      callId: receipt.callId,
      identity,
      // 渲染层不认协议：规格在这里绑成一个纯函数交下去，与 App 共用 core 那一份计算。
      ...(summary === undefined
        ? {}
        : { subjectOf: (input: unknown) => toolSubjectOf(summary, input, DETAIL_LIMIT) }),
    };
  }
  const note = extensionNoteOf(event.unknownType, recordOf(event.payload));
  if (note !== null) {
    // 不带类型码：那是写给机器的内部标识，这一行是 owner 写给人看的话。
    return note === undefined ? undefined : { kind: 'note', ...note, code: undefined };
  }
  return {
    kind: 'note',
    level: 'info',
    text: `收到本端不认识的事件：${event.unknownType}`,
    code: event.unknownType,
  };
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

/** 入参摘要的长度上限。一行行内摘要，不是日志。 */
export const DETAIL_LIMIT = 72;

/** 优先抽出的短字段——有它们就不必把整份 JSON 甩到终端上。 */
const BRIEF_KEYS = [
  'path',
  'file',
  'filepath',
  'file_path',
  'target',
  'command',
  'cmd',
  'script',
  'query',
  'pattern',
  'glob',
  'name',
] as const;

/** 正文类字段：写进摘要等于把文件内容糊在工具行上。 */
const HEAVY_KEYS = new Set([
  'content',
  'contents',
  'body',
  'text',
  'html',
  'data',
  'source',
  'code',
  'input',
  'prompt',
]);

/**
 * 把形状未知的工具入参压成一行。
 *
 * 协议明说 `input` 的形状由工具自定，因此这里**不假设必有某字段**——但若碰巧
 * 带了 path / command 这类短字段，就只报它。否则丢掉 content 等正文后再 JSON 化。
 * 实测 Write 把整份 HTML 塞进 detail，对话区直接变成日志墙。
 */
export function summarizeInput(input: unknown): string | undefined {
  if (input === undefined || input === null) {
    return undefined;
  }
  if (typeof input === 'string') {
    return clampDetail(flatten(input));
  }
  if (typeof input === 'object' && !Array.isArray(input)) {
    const record = input as Readonly<Record<string, unknown>>;
    const brief = briefField(record);
    if (brief !== undefined) {
      return clampDetail(brief);
    }
    const light = lightObject(record);
    if (light === undefined) {
      return undefined;
    }
    const text = safeStringify(light);
    return text === undefined ? undefined : clampDetail(flatten(text));
  }
  const text = safeStringify(input);
  return text === undefined ? undefined : clampDetail(flatten(text));
}

function briefField(record: Readonly<Record<string, unknown>>): string | undefined {
  for (const key of BRIEF_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return flatten(value);
    }
  }
  return undefined;
}

function lightObject(
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (HEAVY_KEYS.has(key)) {
      continue;
    }
    if (typeof value === 'string' && value.length > DETAIL_LIMIT) {
      out[key] = `${value.slice(0, DETAIL_LIMIT - 1)}…`;
      continue;
    }
    out[key] = value;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

function flatten(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function clampDetail(text: string): string | undefined {
  if (text === '') {
    return undefined;
  }
  return text.length <= DETAIL_LIMIT ? text : `${text.slice(0, DETAIL_LIMIT - 1)}…`;
}

function safeStringify(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    // 循环引用等：入参是别人给的，序列化失败不该把一次渲染变成崩溃。
    return undefined;
  }
}

function categoryOf(kind: ToolKind): ToolCategory {
  return (TOOL_CATEGORIES as readonly string[]).includes(kind) ? (kind as ToolCategory) : 'other';
}

function outcomeOf(status: ToolStatus): ToolOutcome {
  return (TOOL_OUTCOMES as readonly string[]).includes(status) ? (status as ToolOutcome) : 'error';
}

/**
 * 运行结局的映射。
 *
 * `max_turns` 与 `truncated` **各自成一态**，绝不并进 `ok`——协议把它们分开
 * 正是为了不让"没做完"读成"做完了"，呈现层把它们合回去等于把这份努力作废。
 * 未知结局（次版本增补）落到 `unknown`：降级呈现，但**判定上归入非成功一侧**。
 */
const RUN_OUTCOME_MAP: Readonly<Record<RunStatus, RunOutcome>> = {
  ok: 'ok',
  error: 'error',
  interrupted: 'interrupted',
  max_turns: 'max-turns',
  truncated: 'truncated',
  /**
   * 端点回了一个本端不认识的终止原因（协议次版本 5 增设的第六态）。
   *
   * 映到呈现层的 `unknown`：两者说的是同一件事——**这次运行到底算不算完成，
   * 我们不知道**。落在非成功一侧是唯一安全的处置（退出码因此是 1），
   * 而端点原样回的那个字符串由协议经 `notice` 与会话日志留痕，不在这条路上丢失。
   */
  unknown_stop: 'unknown',
};

export function runOutcomeOf(status: RunStatus): RunOutcome {
  return RUN_OUTCOME_MAP[status] ?? 'unknown';
}

/** 只有 `ok` 算成功。转出来供命令层做退出码映射（tasks 第 5 节）时用同一份判据。 */
export function isSuccessOutcome(status: RunStatus): boolean {
  return isSuccessfulRun(status);
}

function summaryOf(usage: Usage): RunSummary {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    turns: usage.turns,
    wallMs: usage.wallMs,
  };
}

const EMPTY_SUMMARY: RunSummary = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

function channelOf(channel: string): ViewChannel {
  return channel === 'reasoning' ? 'reasoning' : 'answer';
}

/**
 * 一次运行收尾。**从 switch 里搬出来的**，理由只有一条：那个 switch 顶着圈复杂度
 * 上限，而这一支自己带着两个分叉（错误的详情与错误码各判一次"有没有错误"）。
 * 搬出来不改任何行为，只是让下一次增补协议事件时不必先跟 lint 打一架。
 */
function runFinishedView(
  event: Extract<AgentEvent, { type: 'run.finished' }>,
  runId: string | undefined,
): ViewEvent {
  return {
    kind: 'run-finished',
    ...(runId === undefined ? {} : { runId }),
    outcome: runOutcomeOf(event.status),
    summary: {
      ...summaryOf(event.usage),
      ...(event.peakInputTokens === undefined ? {} : { peakInputTokens: event.peakInputTokens }),
    },
    detail: event.error === undefined ? undefined : event.error.message,
    code: event.error === undefined ? undefined : event.error.code,
  };
}

/**
 * 子代理收尾那一档的说法。三个词取自 `rules/user-facing-copy.md` 的术语表
 * （「收场 / 异常收场」一律写成「已完成 / 已中断 / 执行出错」）。
 *
 * 认不出的**原样返回**，与工具名、运行结局同一条规矩：终态在协议上是可扩展的闭集，
 * 将来长出新值时一个陌生的英文词比一个被吞掉的状态强。
 *
 * 两个消费者：`subagentReportView` 的**空正文**那一支，以及 `subagentStatusView`。
 */
const SUBAGENT_REPORT_LABELS: Readonly<Record<SubagentTerminalStatus, string>> = {
  completed: '已完成',
  failed: '执行出错',
  interrupted: '已中断',
};

/**
 * 子代理交回了一份报告。
 *
 * ## 为什么必须有这一支
 *
 * 从前 `session/replay.ts` 把这条会话事件扔进 `default` 分支、降级成一条通用 notice，
 * 于是 `topos replay` 至少还打得出一行「subagent.report」。投影规则落地之后它变成了
 * 一条真的 `subagent.report` 协议事件，而这里一个分支都没有——`translateEvent` 返回
 * `undefined`，两个调用方（`commands/replay.ts`、`view/session-view.ts`）都跳过，
 * **一个字都不打**。那是一次真回归，且没有任何一处会报错。
 *
 * `replay.ts` 文件头自己写着两个宿主对同一段历史必须给出同一份呈现；桌面端点开历史
 * 会话看得见那张卡，命令行这一路却整段消失，正是它说的那种分歧。
 *
 * ## 措辞
 *
 * **这一行自己不打子代理标识**：它按协议是不透明串，`process-names.ts` 那条裁决管的
 * 是同一件事。正文原样透传——历史那条链上它是当初进模型上下文的全文（含包裹说明，
 * 见 `SubagentReportEvent.summary` 上的说明），里面那个标识是**日志里真有的字**，
 * 而 `topos replay` 要的正是逐字重现；实时那条链上它是裸结论，不带标识。
 *
 * **有正文时一个字都不往前面加。** 从前这里无条件拼一句「子代理已完成，报告如下：」，
 * 而回放那条路的正文自己就以一模一样的一句开头（`renderSubagentReport` 的产物），
 * 于是 `topos replay` 把同一件事说两遍，第二遍还带着一个 36 位的标识。`summary`
 * 两种来路在这里分辨不出来（D7 已经否掉"解析包裹格式"），只能二选一：**选逐字重现**
 * ——`topos replay` 这一路要的就是它，而凭空拼一句正是「投影不得凭空拼接」的另一面。
 *
 * 代价如实记：实时那条路少一句归属说明，且 `failed` 与 `interrupted` 在有正文时
 * 只剩同一个 `warn` 徽标、分不出是哪一种（空正文那一支仍旧说得出，见下）。归属并没有
 * 完全丢——它紧挨着自己那次 `subagent_start` 的工具行，且行尾带着 `subagent.report` 这个码。
 *
 * 空正文单独说一句：`failed` / `interrupted` 的报告按定义可能什么都没来得及总结
 * （插件那侧录下来的就是 `{ status: 'failed', summary: '' }`），此时**没有正文可以
 * 逐字重现**，不说话就是一行都不打；这一支于是把终态摆出来。
 */
function subagentReportView(event: SubagentReportEvent): ViewEvent {
  const label = SUBAGENT_REPORT_LABELS[event.status] ?? event.status;
  return {
    kind: 'note',
    // 非正常收尾用 `warn`：混进普通信息流里，一次没跑完的子代理会被划过去。
    level: event.status === 'completed' ? 'info' : 'warn',
    text: event.summary === '' ? `子代理${label}，未留下报告正文。` : event.summary,
    code: 'subagent.report',
  };
}

/**
 * 子代理**怎么收的尾**。
 *
 * ## 为什么必须有这一支
 *
 * 报告那一支改成**逐字重现**报告正文之后（回放那条路要的就是它，见
 * `subagentReportView`），实时那条路上有正文的 `failed` 与 `interrupted` 只剩同一个
 * `warn` 徽标——「没跑完」看得出来，「是出错还是被中断」看不出来。而这个字日志一侧
 * 不缺：`subagent.status` 自己带着 `status` 与 `reason`，此前只是命令行没给它分支。
 *
 * `reason` 尤其只有这一条路带得出来：协议上它是**给人读的一句话**（崩溃的异常、
 * 中断者给的话、预算耗尽三类没有共同闭集，见 `SubagentStatusEvent` 的说明），
 * 而报告事件上压根没有这一格。
 *
 * ## 为什么只打非正常收尾那两种
 *
 *  - `running`：这次派出**工具行已经打过了**（`subagent_start` 那一行带着专家名与
 *    任务说明）。再打一行"开始了"是同一件事说两遍，而本节刚为此撤掉过一句拼接；
 *  - `completed`：紧跟着的报告行就是它的结论，正常收尾的"怎么收的尾"没有第二句可说。
 *
 * 于是这一支**只在多出信息时才占一行**。空正文的 `failed` / `interrupted` 会与报告
 * 那一行同时出现，但两行说的不是一件事：这一行答"为什么没跑完"，那一行答"没有结论"。
 *
 * ## 措辞
 *
 * **自己不打子代理标识**（与 `subagentReportView`、`process-names.ts` 同一条裁决）；
 * 三个终态词取 `rules/user-facing-copy.md` 的术语表，与报告那一支共用同一张表。
 */
function subagentStatusView(event: SubagentStatusEvent): ViewEvent | undefined {
  if (event.status === 'running' || event.status === 'completed') {
    return undefined;
  }
  const label = SUBAGENT_REPORT_LABELS[event.status] ?? event.status;
  const reason = (event.reason ?? '').trim();
  return {
    kind: 'note',
    // 与报告行同一档：非正常收尾混进普通信息流里会被划过去。
    level: 'warn',
    text: reason === '' ? `子代理${label}。` : `子代理${label}。原因：${reason}`,
    code: 'subagent.status',
  };
}

/** 入参原样随视图事件带下去（不透明），只交给回执里的摘要规格；渲染层自己不读。 */
function toolStartedView(
  event: Extract<AgentEvent, { type: 'tool.started' }>,
  runId: string | undefined,
): ViewEvent {
  return {
    kind: 'tool-started',
    runId,
    callId: event.callId,
    name: event.name,
    category: categoryOf(event.kind),
    detail: summarizeInput(event.input),
    ...(event.input === undefined ? {} : { subjectInput: event.input }),
  };
}

/**
 * 翻译一个协议事件。返回 `undefined` 表示"这个事件没有呈现意图"。
 *
 * 未知事件**必须降级成一行提示而不是被丢掉**：协议 README 明写界面对未知事件
 * 降级呈现、不得崩溃。悄悄丢弃在功能上等价于崩溃前的沉默——三方插件发来的东西
 * 会凭空消失，而现场没有任何线索。
 */
export function translateEvent(
  event: AgentEvent,
  context: { readonly runId?: string | undefined } = {},
): ViewEvent | undefined {
  switch (event.type) {
    case 'run.started':
      // `runId` 按**可能缺省**处理：类型上它是必填，但来自增补之前版本的帧里没有它，
      // 而解码器不会替我们从帧头补。断言它一定在，等于把旧端的帧渲染成 `undefined`。
      return {
        kind: 'run-started',
        runId: event.runId ?? undefined,
        sessionId: event.sessionId,
      };
    case 'message.delta':
      return {
        kind: 'text',
        channel: channelOf(event.channel),
        segmentId: event.messageId,
        text: event.text,
      };
    case 'message.end':
      return { kind: 'text-end', channel: channelOf(event.channel), segmentId: event.messageId };
    /*
     * 模型**正在生成**这次调用的入参（协议次版本 11）。
     *
     * 翻成既有的 `tool-started`，不新增视图事件：渲染层早就按 `callId` 去重
     * （"同一个 callId 重复开始：更新已有那一行，绝不再追加一行"），于是
     * pending → pending → started 落在**同一行**上，字节数一路长上去，最后被
     * 真正的入参摘要顶替。新增一种视图事件反而要在渲染层再写一遍归组。
     *
     * `category` 走 `other`：这一刻还不知道它是读是写——`kind` 由工具分发时定，
     * 而那要等入参收全。猜一个会让图标在真正开始时跳变。
     */
    case 'tool.pending':
      return {
        kind: 'tool-started',
        runId: context.runId,
        callId: event.callId,
        name: event.name,
        category: 'other',
        detail: `接收入参 ${formatBytes(event.bytes)}`,
      };
    case 'tool.progress':
      return {
        kind: 'tool-progress',
        runId: context.runId,
        callId: event.callId,
        text: event.text,
      };
    case 'tool.started':
      return toolStartedView(event, context.runId);
    case 'tool.finished':
      return {
        kind: 'tool-finished',
        runId: context.runId,
        callId: event.callId,
        // 同 `run.started.runId`：类型上必填，但增补之前的帧里没有，
        // 解码器也不替它补。按**可能缺省**处理，断言它一定在就会渲染出 `undefined`。
        name: event.name ?? undefined,
        category: categoryOf(event.kind),
        outcome: outcomeOf(event.status),
        durationMs: event.durationMs,
        detail: event.error === undefined ? undefined : event.error.message,
      };
    case 'artifact.published':
      // `kind` 在协议上刻意是**不透明字符串**，这里原样带过去：对端多出一档新分类时，
      // 界面显示一个没见过的词就够了，而枚举会让这一整行渲染成空白。
      return {
        kind: 'artifact-published',
        id: event.artifact.id,
        name: event.artifact.name,
        category: event.artifact.kind,
        bytes: event.artifact.bytes,
        labels: event.artifact.labels,
        excerpt: event.artifact.preview?.excerpt,
      };
    case 'artifact.superseded':
      return { kind: 'artifact-superseded', id: event.id, by: event.by };
    // `subagent.started` 在命令行上刻意不打：工具行已经带着专家名与任务说明打过
    // 这次派出了。另外两支各有各的用处，理由分别写在两个 view 函数上。
    case 'subagent.report':
      return subagentReportView(event);
    case 'subagent.status':
      return subagentStatusView(event);
    case 'context.pressure':
      /**
       * 上下文逼近上限。**给数不给形容词**：只说"快满了"，用户没法判断该收尾、
       * 该压缩还是该忽略；把估算值与上限一起摆出来，这个判断才做得了。
       *
       * 用 `warn` 而不是 `info`：它是一件要人做决定的事，混进普通信息流里会被划过去。
       */
      return {
        kind: 'note',
        level: 'warn',
        text:
          `上下文用量约 ${event.estimatedTokens} token，已达上限 ${event.limitTokens} 的 ` +
          `${Math.round(event.thresholdRatio * 100)}%（阈值 ${event.thresholdTokens}）。`,
        code: 'context.pressure',
      };
    case 'notice':
      return { kind: 'note', level: event.level, text: event.message, code: event.code };
    case 'error':
      return {
        kind: 'note',
        level: 'error',
        text: event.error.message,
        code: event.error.code,
      };
    case 'run.finished':
      return runFinishedView(event, context.runId);
    case '$unknown':
      return unknownEventView(event, context.runId);
  }
}

/** 运行尚未收尾时的空摘要。命令层在异常收场时也要能给出一份形状完整的摘要。 */
export { EMPTY_SUMMARY };
