/**
 * 回放的**派生那一层**：`SessionReplay` → 界面认得的形状，外加全部中文措辞。
 *
 * ## 为什么措辞全在这一侧
 *
 * design D6：折叠（「日志里发生过什么」）在 core，措辞在客户端。core 那边一个字的
 * 中文都不带，只给 `kind` / `outcome` / `code` 三种码。把码直接拼进中文句子的下场
 * 上一轮已经付过一次代价——用户读到「日志第 12 条：orphan-tool-result」，半句中文
 * 半句实现细节，而那个英文词恰恰是他唯一需要看懂的部分。
 *
 * ## 为什么是全量 `Record` 而不是 `Partial` 或 `?? code`
 *
 * 与 `RUN_INSPECT_ISSUE_LABELS`、`@topos/doctor` 的 `SOURCE_LABELS` 同一条规矩：
 * **core 加一档，这里编译当场红**。留一个 `?? kind` 的兜底分支，新增的那一档就会
 * 悄悄漏出英文码，而屏幕上那句话看着毫无破绽——没有任何东西会报错。
 *
 * ## 归因不在这里编
 *
 * 一次运行为什么停，说法全部来自 `@topos/doctor`（经 `run-inspect-view.ts` 的
 * `adviceOf`），与诊断页上面三段读的是同一句话。命令行与桌面各写一份的下场是
 * 同一台机器上两个客户端给出不同结论，而那种分叉不会有人发现。
 */
import type {
  ReplayEntry,
  ReplayEntryKind,
  ReplayToolCall,
  SessionReplay,
  SessionReplayRun,
} from '@topos/core/observability';

import { segmentsOf, serializeMention } from '../../../shared/lib/mention.js';
import { adviceOf, type FailureAdvice } from './run-inspect-view.js';

type SubagentStatus = Extract<ReplayEntry, { kind: 'subagent-report' }>['status'];
type NoticeLevel = Extract<ReplayEntry, { kind: 'notice' }>['level'];
type ToolOutcome = NonNullable<ReplayToolCall['outcome']>;
type ToolErrorCode = NonNullable<ReplayToolCall['code']>;

/** 回放里那十档条目的中文说法。**全量、无兜底**——core 加一档，这里编译当场红。 */
export const REPLAY_ENTRY_LABELS: Readonly<Record<ReplayEntryKind, string>> = {
  'session-started': '会话开始',
  'session-forked': '会话派生',
  'system-prompt': '系统提示词',
  'run-tools': '工具清单',
  work: '任务清单',
  user: '用户',
  assistant: '助手',
  'approval-requested': '审批请求',
  'approval-resolved': '审批结果',
  'compaction-summary': '压缩摘要',
  'compaction-lock': '压缩过程',
  'subagent-report': '子代理回报',
  'member-wakeup': '协作通知',
  notice: '提示',
  'orphan-tool-result': '无归属的工具结果',
  presented: '能力记录',
  other: '其他记录',
};

export const SUBAGENT_STATUS_LABELS: Readonly<Record<SubagentStatus, string>> = {
  completed: '已交付',
  failed: '未完成',
  interrupted: '已中止',
};

export const NOTICE_LEVEL_LABELS: Readonly<Record<NoticeLevel, string>> = {
  info: '提示',
  warn: '警告',
};

/** 工具结果两档。**缺席是第三档**，由 `TOOL_PENDING_LABEL` 说，不折进这两个里。 */
export const TOOL_OUTCOME_LABELS: Readonly<Record<ToolOutcome, string>> = {
  ok: '成功',
  error: '出错',
};

/**
 * 调了没结果。
 *
 * **与「出错」必须分开**：前者是运行被掐在中途或进程崩了（结果根本没写下来），
 * 后者是工具跑完了并且报了错。合成一档，「这次运行死在哪儿」就再也读不出来了。
 */
export const TOOL_PENDING_LABEL = '未返回结果';

/** 认不出的工具错误码。今天到不了（下面那张表是全量的），留着是给将来的宿主。 */
export const UNKNOWN_TOOL_ERROR_LABEL = '未知错误码';

/** 工具错误码的中文说法。**全量**：core 的 `TOOL_ERROR_CODES` 加一档，这里编译当场红。 */
export const TOOL_ERROR_LABELS: Readonly<Record<ToolErrorCode, string>> = {
  'invalid-input': '入参非法',
  'path-outside-workspace': '路径超出工作区范围',
  'file-not-read': '文件尚未读取',
  'no-match': '无匹配项',
  'multiple-matches': '匹配到多处',
  'resource-not-found': '资源不存在',
  'artifact-not-found': '我的文件中不存在该产物',
  'artifact-cleaned': '产物存在，内容已清理',
  'approval-target-changed': '审批后实际目标发生变化，工具未执行',
  'read-only-mode': '本次运行为只读模式，禁止写入',
  'read-failed': '读取失败',
  'write-failed': '写入失败',
  'sandbox-denied': '沙箱拦下了该命令的某个动作',
  'sandbox-unavailable': '本机无可用沙箱后端',
  'sandbox-mode-not-confinable': '当前为不受限模式，无法进入沙箱',
  'enforcement-insufficient': '沙箱约束强度不满足要求',
  'sandbox-runner-failure': '沙箱未启动，命令未执行',
  'launch-failed': '进程启动失败',
  timeout: '超时',
  'command-failed': '命令以非零退出',
  'search-failed': '检索失败',
  'external-tool-failed': '外部工具执行失败',
  'external-tool-unavailable': '外部工具当前不可用',
};

/** 一个工具错误码该怎么说。认不出时**不把码拼进句子**，那个值只进 `data-*` 与 `title`。 */
export function toolErrorLabelOf(code: string | undefined): string | undefined {
  if (code === undefined) {
    return undefined;
  }
  return TOOL_ERROR_LABELS[code as ToolErrorCode] ?? UNKNOWN_TOOL_ERROR_LABEL;
}

/** 一次工具调用的结果该怎么说。**缺席单独一档**，见 `TOOL_PENDING_LABEL`。 */
export function toolOutcomeLabelOf(outcome: ToolOutcome | undefined): string {
  return outcome === undefined ? TOOL_PENDING_LABEL : TOOL_OUTCOME_LABELS[outcome];
}

/** 一条条目在界面上的样子。`kind` 原样留着，但它只进 `data-*`，不进正文。 */
export interface ReplayEntryView {
  readonly seq: number;
  readonly kind: ReplayEntryKind;
  /** 这一条属于哪一档，中文。 */
  readonly label: string;
  /** 这一条具体是什么，一行中文。**永远不为空**：空行读起来像是渲染坏了。 */
  readonly detail: string;
  /** 挂在这条助手消息下面的工具调用。别的档一律是空数组。 */
  readonly toolCalls: readonly ReplayToolCall[];
  readonly at?: number;
}

/** 一行摘要的长度上限。它是摘要不是正文——整段塞进去会把这一列顶垮。 */
const DETAIL_LIMIT = 96;

/**
 * 一行摘要的截断。
 *
 * ## 不许把一处提及切成两半
 *
 * 日志里存的是**序列化形式**（`@file{uploads/image.png|image.png}`，35 字），而界面
 * 上它会被还原成一枚写着 `image.png` 的芯片（`MentionText`）。按字符数硬切的话，
 * 切点落进大括号里就会得到 `@file{uploads/ima…`——**一段再也解析不出来的残句**，
 * 芯片没了，露出来的是实现细节。
 *
 * 所以按**段**切：文本段可以切，提及段要么整个留下、要么整个不要。长度也按**显示
 * 长度**算（提及按它的标签长度），否则一句带三处提及的话会因为那些看不见的语法
 * 被提前砍掉大半。
 */
function clamp(text: string, limit = DETAIL_LIMIT): string {
  const line = text.split('\n')[0]?.trim() ?? '';
  let out = '';
  let shown = 0;
  for (const part of segmentsOf(line)) {
    const raw = part.type === 'text' ? part.text : serializeMention(part.mention);
    const width = part.type === 'text' ? part.text.length : part.mention.label.length;
    if (shown + width <= limit) {
      out += raw;
      shown += width;
      continue;
    }
    // 文本段还能切一刀；提及段切不得，到此为止。
    if (part.type === 'text') {
      out += part.text.slice(0, Math.max(limit - shown - 1, 0));
    }
    return `${out}…`;
  }
  return out;
}

function counted(value: number): string {
  return value.toLocaleString('en-US');
}

function joined(...parts: readonly string[]): string {
  return parts.filter((part) => part !== '').join(' · ');
}

function systemPromptDetail(entry: Extract<ReplayEntry, { kind: 'system-prompt' }>): string {
  const sections = entry.sections?.length ?? 0;
  return joined(`共 ${counted(entry.text.length)} 字`, sections === 0 ? '' : `${sections} 段`);
}

function runToolsDetail(entry: Extract<ReplayEntry, { kind: 'run-tools' }>): string {
  return `本轮启用 ${counted(entry.tools.length)} 个工具`;
}

function workDetail(entry: Extract<ReplayEntry, { kind: 'work' }>): string {
  const count = entry.workIds?.length ?? 0;
  return joined(clamp(entry.text), count === 0 ? '' : `${counted(count)} 项`);
}

function userDetail(entry: Extract<ReplayEntry, { kind: 'user' }>): string {
  const attached = entry.attachments === 0 ? '' : `含 ${counted(entry.attachments)} 份附件`;
  return joined(clamp(entry.text), attached) || '（无输出）';
}

function assistantDetail(entry: Extract<ReplayEntry, { kind: 'assistant' }>): string {
  const said = clamp(entry.text ?? '');
  if (said !== '') {
    return said;
  }
  // 只调工具不说话是常态。**那时也得有话说**——一行空白读起来像是渲染坏了。
  return entry.toolCalls.length === 0
    ? '（无输出，且未调用工具）'
    : `（无输出，直接调用 ${counted(entry.toolCalls.length)} 次工具）`;
}

function compactionDetail(entry: Extract<ReplayEntry, { kind: 'compaction-summary' }>): string {
  return joined(`取代了第 ${entry.replacesThroughSeq} 条之前的对话`, clamp(entry.text));
}

const COMPACTION_OUTCOME_LABELS: Readonly<Record<string, string>> = {
  completed: '完成',
  failed: '失败',
  // 上一个运行时实例死在压缩中间，留下一把没人来闭合的锁，本次把它收了。
  abandoned: '残留的压缩锁已回收',
};

/**
 * 压缩的开始与收场该怎么说。
 *
 * **候选序号与实际序号不同就摆出来**：那说明遮蔽边界被往回推过（为了不切断一对
 * 工具调用与结果），而"为什么少压了两条"在事后只能从这两个数的差看出来。相同时
 * 不摆——一行摘要里塞两个一样的数字只是噪音。
 */
function compactionLockDetail(entry: Extract<ReplayEntry, { kind: 'compaction-lock' }>): string {
  if (entry.phase === 'started') {
    const moved =
      entry.candidateSeq !== undefined && entry.candidateSeq !== entry.throughSeq
        ? `（原定第 ${entry.candidateSeq} 条，为不切断工具调用而回退）`
        : '';
    return joined('开始', `折叠第 ${entry.throughSeq ?? '?'} 条及之前的对话${moved}`);
  }
  return joined(
    '结束',
    COMPACTION_OUTCOME_LABELS[entry.outcome ?? ''] ?? entry.outcome ?? '',
    entry.reason === undefined ? '' : clamp(entry.reason),
  );
}

function subagentDetail(entry: Extract<ReplayEntry, { kind: 'subagent-report' }>): string {
  // 不点专家时是通用子代理。**如实说**，别拿那串标识充数——它是写给模型看的。
  return joined(
    entry.expert ?? '通用子代理',
    SUBAGENT_STATUS_LABELS[entry.status],
    clamp(entry.text),
  );
}

function noticeDetail(entry: Extract<ReplayEntry, { kind: 'notice' }>): string {
  // `code` 刻意不进正文：它是机器读的，摆在 `data-*` 上。
  return joined(NOTICE_LEVEL_LABELS[entry.level], clamp(entry.message));
}

function orphanDetail(entry: Extract<ReplayEntry, { kind: 'orphan-tool-result' }>): string {
  return joined(
    entry.name,
    toolOutcomeLabelOf(entry.outcome),
    toolErrorLabelOf(entry.code) ?? '',
    `${counted(entry.outputChars)} 字`,
  );
}

/**
 * 逃生舱那一档。
 *
 * **`eventType` 是这一页上唯一原样摆出来的码**，而且是刻意的：这一档的定义就是
 * 「认不出的事件类型，含将来新增的」，没有任何闭集能给它配一张全量措辞表。
 * 前面那句中文说清了它是什么，码本身摆成等宽芯片——它是跳回日志现场的线索。
 *
 * **能力块落下的记录印信封里那个类型，不印信封的名字。** 扩展事件的 `eventType`
 * 恒等于 `extension`，十条记录印出来是十句一模一样的话——而其中一条
 * （宿主的 `summon.selected`）的全部意义就是回答排障的人那句「这段对话中途换过
 * 人吗」，长成同一句时他一条都分不出来。前一句中文也跟着换：它不是"认不出"，
 * 是一份由某个能力提供的记录，用户读到这一行时该知道去哪一块找它。
 */
function otherDetail(entry: Extract<ReplayEntry, { kind: 'other' }>): string {
  if (entry.extType === 'topos.memory.context') {
    return memoryContextDetail(entry.extensionPayload);
  }
  if (entry.extType !== undefined) {
    return `能力提供的记录 ${entry.extType}`;
  }
  return `未知记录类型 ${entry.eventType}`;
}

function memoryContextDetail(payload: Readonly<Record<string, unknown>> | undefined): string {
  if (payload === undefined) {
    return '本轮记忆记录暂不可用';
  }
  const records = Array.isArray(payload.records) ? payload.records : [];
  if (payload.degraded === true) {
    return `记忆检索已降级，本轮参考了 ${counted(records.length)} 条记忆`;
  }
  return `本轮参考了 ${counted(records.length)} 条记忆`;
}

function memoryContextTextsOf(entry: ReplayEntry): readonly string[] | undefined {
  if (entry.kind !== 'other' || entry.extType !== 'topos.memory.context') {
    return undefined;
  }
  const records = Array.isArray(entry.extensionPayload?.records)
    ? entry.extensionPayload.records
    : [];
  return records.flatMap((record) => {
    const text = (record as { text?: unknown }).text;
    return typeof text === 'string' && text.trim() !== '' ? [text.trim()] : [];
  });
}

/**
 * 一条条目摊成界面要的形状。
 *
 * **`switch` 没有 `default`**：核心加一档而这里忘了处理，`never` 那一行编译当场红。
 * 兜底分支会让新增的那一档显示成一行空白，而空白与"这一条本来就没内容"分不开。
 */
export function replayEntryViewOf(entry: ReplayEntry): ReplayEntryView {
  return {
    seq: entry.seq,
    kind: entry.kind,
    label: labelOf(entry),
    detail: detailOf(entry),
    toolCalls: entry.kind === 'assistant' ? entry.toolCalls : [],
    ...(entry.at === undefined ? {} : { at: entry.at }),
  };
}

function labelOf(entry: ReplayEntry): string {
  if (entry.kind === 'presented') {
    return entry.display.tag ?? REPLAY_ENTRY_LABELS.presented;
  }
  return entry.kind === 'other' && entry.extType === 'topos.memory.context'
    ? '记忆'
    : REPLAY_ENTRY_LABELS[entry.kind];
}

/**
 * owner 解释得出来的扩展事件（G2 / U5）：说明一行取描述的「标题 · 摘要 · 状态」，
 * 与转录卡片抬头同一套字段；正文只取文本块，展开区里读。
 */
function presentedDetail(entry: Extract<ReplayEntry, { kind: 'presented' }>): string {
  return joined(entry.display.title, entry.display.summary ?? '', entry.display.state ?? '');
}

function presentedTextOf(entry: ReplayEntry): string | undefined {
  if (entry.kind !== 'presented') {
    return undefined;
  }
  const texts = (entry.display.blocks ?? []).flatMap((block) =>
    block.kind === 'text' && block.text.trim() !== '' ? [block.text.trim()] : [],
  );
  return texts.join('\n\n');
}

function detailOf(entry: ReplayEntry): string {
  switch (entry.kind) {
    case 'session-started':
      return '会话已开始';
    case 'session-forked':
      return `从已有会话派生，复制 ${counted(entry.seedCount)} 条记录`;
    case 'system-prompt':
      return systemPromptDetail(entry);
    case 'run-tools':
      return runToolsDetail(entry);
    case 'work':
      return workDetail(entry);
    case 'user':
      return userDetail(entry);
    case 'assistant':
      return assistantDetail(entry);
    case 'approval-requested':
      return `${entry.toolName} · ${entry.actionSummary}`;
    case 'approval-resolved':
      return approvalDecisionDetail(entry.decision);
    case 'compaction-summary':
      return compactionDetail(entry);
    case 'compaction-lock':
      return compactionLockDetail(entry);
    case 'subagent-report':
      return subagentDetail(entry);
    case 'member-wakeup':
      return joined(SUBAGENT_STATUS_LABELS[entry.status], clamp(entry.text));
    case 'notice':
      return noticeDetail(entry);
    case 'orphan-tool-result':
      return orphanDetail(entry);
    case 'presented':
      return presentedDetail(entry);
    case 'other':
      return otherDetail(entry);
    default: {
      const exhaustive: never = entry;
      return exhaustive;
    }
  }
}

function approvalDecisionDetail(
  decision: Extract<ReplayEntry, { kind: 'approval-resolved' }>['decision'],
): string {
  switch (decision) {
    case 'allowed-once':
      return '已允许本次操作';
    case 'rejected':
      return '已拒绝本次操作';
    case 'cancelled':
      return '审批已取消';
    case 'unavailable':
      return '审批通道不可用';
  }
}

/**
 * 这条会话该叫什么。
 *
 * **只能是用户自己说的第一句话**：`HostSession` 上没有标题这个字段，而会话标识是
 * 一串 uuid。跨运行取第一条——用户往往在第二次运行才说清要干什么，但第一句仍然
 * 是这条对话的由来。
 *
 * **一条用户条目都没有时缺席，不编一个**：编出来的「未命名会话」会让一份坏到只剩
 * 系统提示词的日志，和一份正常但还没开口的会话在列表里长得一模一样。
 */
export function replaySessionTitleOf(replay: SessionReplay): string | undefined {
  for (const run of replay.runs) {
    for (const entry of run.entries) {
      if (entry.kind === 'user') {
        const text = clamp(entry.text, 40);
        if (text !== '') {
          return text;
        }
      }
    }
  }
  return undefined;
}

/**
 * 这次运行烧了多少 token（四项之和）。
 *
 * **没记账时缺席，不是 0**（design D8）。摆一个 0 是在断言"一个 token 都没烧"，
 * 而事实是"当时没记下来，永远补不回来"——两者的下一步完全不同。真的烧了 0 的
 * 运行照样给 0：那是一个事实，不是缺失。
 */
export function replayTokenTotalOf(run: SessionReplayRun): number | undefined {
  const tokens = run.tokens;
  if (tokens === undefined) {
    return undefined;
  }
  return (
    tokens.inputTokens + tokens.outputTokens + tokens.cacheReadTokens + tokens.cacheWriteTokens
  );
}

/** 展开一次工具调用时摆出来的入参。 */
export interface ToolInputView {
  /** 摆到屏幕上的那一段。**可能是截断后的**，看 `truncated`。 */
  readonly text: string;
  /** 原本有多长（字符数）。截断时靠它说清"被截掉了多少"。 */
  readonly chars: number;
  readonly truncated: boolean;
  /** 这是模型吐出来的坏 JSON，没解析成。**它正是"这次调用为什么没结果"的答案**。 */
  readonly malformed: boolean;
}

/**
 * 入参正文的长度上限。
 *
 * **这个数是界面层定的，core 刻意没定**（`ReplayToolCall.input` 是原样带出来的）：
 * 一次 `Write` 调用的 `content` 能有上百 KB，摆全会把这一页顶垮。截断本身不是问题，
 * **偷偷截断才是**——用户以为读到的是全部，而排障恰恰要看被截掉的那一半在不在。
 * 所以 `ToolInputView` 一并带回原长，界面上明说"共 N 字，这里只摆了前 M 字"。
 */
export const TOOL_INPUT_LIMIT = 1_200;

/**
 * 一次调用的入参该怎么摆。**两样都没有时整个缺席**——给一个空折叠区只是碍事。
 *
 * 序列化放在这里而不是在折叠那一层：只有用户真的点开某一次调用时才会走到，
 * 而一次运行的入参合起来能有几 MB，整页渲染时全部 `JSON.stringify` 一遍是白烧。
 */
export function toolInputViewOf(
  call: ReplayToolCall,
  limit: number = TOOL_INPUT_LIMIT,
): ToolInputView | undefined {
  if (call.malformedInput !== undefined) {
    return { ...clip(call.malformedInput, limit), malformed: true };
  }
  if (call.input === undefined) {
    return undefined;
  }
  return { ...clip(stringify(call.input), limit), malformed: false };
}

/** 展开一条条目时摆出来的正文。与 `ToolInputView` 同一个形状，只是没有"坏 JSON"那一档。 */
export interface ReplayBodyView {
  /** 摆到屏幕上的那一段。**可能是截断后的**，看 `truncated`。 */
  readonly text: string;
  /** 原本有多长（字符数）。截断时靠它说清"被截掉了多少"。 */
  readonly chars: number;
  readonly truncated: boolean;
}

/**
 * 有正文可展开的那几档。
 *
 * **判据是"这一条自带一段模型真的读到过的长文本"**，不是"这一档看起来重不重要"。
 * 照这条判据，`system-prompt` 之外还有三档：压缩摘要（它取代了一整段被折叠掉的
 * 对话，**那段原文此后再也没有别的地方能读到**）、记忆注入、子代理回报。
 *
 * 从前只开了 `system-prompt` 一档，理由写的是"这次修的是用户报的那一条"。用户随后
 * 报的正是下一条：「诊断里无法看记忆压缩的详情」——摘要在列表里只剩开头那 96 字，
 * 而它恰恰是这一页上最需要读全的东西。
 */
const BODY_KINDS = ['system-prompt', 'compaction-summary', 'subagent-report'] as const;

type BodyEntry = Extract<ReplayEntry, { kind: (typeof BODY_KINDS)[number] }>;
type MemoryContextEntry = Extract<ReplayEntry, { kind: 'other' }> & {
  readonly extType: 'topos.memory.context';
};
type BodyCapableEntry =
  BodyEntry | MemoryContextEntry | Extract<ReplayEntry, { kind: 'presented' }>;

/**
 * 一条条目展开之后摆什么。**没有正文时整个缺席**——给一个空折叠区只是碍事。
 *
 * ## 这里**不截断**
 *
 * 从前卡在 8000 字，理由是"整段塞进 DOM 会把这一页顶垮"。那个顾虑本身没错，但它
 * 早就由**另一道闸**管着：正文那一块的高度上限写在 CSS 里，超出的部分自己滚。
 * 两道闸叠在一起的实际后果只有一个——**这一页上唯一读不全的，恰恰是用户点开它
 * 想读的那段话**。一份注入了技能与记忆的系统提示词轻松过万字，卡在 8000 意味着
 * 每一次排障都从"我看不到后面写了什么"开始。
 *
 * `chars` 与 `truncated` 两个字段留着：形状与 `ToolInputView` 一致（那边**仍然**
 * 截断，一次 `Write` 的 `content` 能有上百 KB，而那是入参不是正文），且哪天真要为
 * 某一档加回上限时，界面上"共 N 字"那句话不用重写。
 */
export function replayEntryBodyOf(entry: ReplayEntry): ReplayBodyView | undefined {
  const presented = presentedTextOf(entry);
  if (presented !== undefined) {
    return presented === ''
      ? undefined
      : { text: presented, chars: presented.length, truncated: false };
  }
  const memoryTexts = memoryContextTextsOf(entry);
  if (memoryTexts !== undefined) {
    if (memoryTexts.length === 0) {
      return undefined;
    }
    const text = memoryTexts.join('\n\n');
    return { text, chars: text.length, truncated: false };
  }
  if (!isBodyEntry(entry) || entry.text === '') {
    return undefined;
  }
  return { text: entry.text, chars: entry.text.length, truncated: false };
}

/**
 * 这一条点不点得开。**与取正文分开**：渲染每一行时都要问一次这个，而取正文会切一份
 * 上万字的串出来——那一份只在用户真的点开时才该产生。
 */
function isBodyEntry(entry: ReplayEntry): entry is BodyEntry {
  return (BODY_KINDS as readonly string[]).includes(entry.kind);
}

export function replayEntryHasBody(entry: ReplayEntry): entry is BodyCapableEntry {
  const presented = presentedTextOf(entry);
  if (presented !== undefined) {
    return presented !== '';
  }
  const memoryTexts = memoryContextTextsOf(entry);
  if (memoryTexts !== undefined) {
    return memoryTexts.length > 0;
  }
  return isBodyEntry(entry) && entry.text !== '';
}

/**
 * 序列化失败也要有东西可看。
 *
 * 循环引用会让 `JSON.stringify` 直接抛——那时整条工具行连带整页一起白掉，而根因
 * 是一个与用户毫无关系的细节。抛了就退回一句交代，不让它把页面带走。
 */
function stringify(input: unknown): string {
  try {
    return JSON.stringify(input, null, 2) ?? String(input);
  } catch {
    return '（入参无法序列化，可能存在循环引用）';
  }
}

/**
 * 截断**只有这一处实现**：工具入参与提示词正文共用它。
 *
 * 两处各写一遍的下场是其中一处哪天忘了带回原长，而那正是"偷偷截断"——用户以为
 * 自己读到了全部，屏幕上毫无破绽。
 */
function clip(text: string, limit: number): ReplayBodyView {
  const truncated = text.length > limit;
  return {
    text: truncated ? text.slice(0, limit) : text,
    chars: text.length,
    truncated,
  };
}

/**
 * 这次运行为什么停。**一个字的措辞都不新写**——判定与说法全部来自 `@topos/doctor`，
 * 与诊断页上面那两段读的是同一句话。
 *
 * **没收场就不给归因**（与 `runInspectViewOf` 同一条）：硬给一个的话，一次还在跑的
 * 运行会在回放里显示成失败，而它下一秒可能就好好收场了。
 */
export function replayRunAdviceOf(
  run: SessionReplayRun,
  sandboxRemedy: string,
): FailureAdvice | undefined {
  if (run.status === undefined) {
    return undefined;
  }
  return adviceOf(
    {
      ...(run.runId === undefined ? {} : { runId: run.runId }),
      status: run.status,
      toolErrorCodes: toolErrorCodesOf(run),
      ...(run.errorCode === undefined ? {} : { errorCode: run.errorCode }),
      ...(run.interruptedBy === undefined ? {} : { interruptedBy: run.interruptedBy }),
    },
    sandboxRemedy,
  );
}

/**
 * 这一段里失败的工具码，**按发生顺序**。
 *
 * 顺序要紧：归因挑的是"第一个属于 never-ran 家族的"，取最后一条会指向一个与终止
 * 无关的原因，而那种错误看着毫无破绽（`run-inspect-view.ts` 那边一字不差的理由）。
 *
 * **没主的工具结果也算进来**：它同样是一次真实的失败，只是配不上发起它的那次调用。
 */
export function toolErrorCodesOf(run: SessionReplayRun): readonly string[] {
  const codes: string[] = [];
  for (const entry of run.entries) {
    if (
      entry.kind === 'orphan-tool-result' &&
      entry.outcome === 'error' &&
      entry.code !== undefined
    ) {
      codes.push(entry.code);
    }
    if (entry.kind !== 'assistant') {
      continue;
    }
    for (const call of entry.toolCalls) {
      if (call.outcome === 'error' && call.code !== undefined) {
        codes.push(call.code);
      }
    }
  }
  return codes;
}
