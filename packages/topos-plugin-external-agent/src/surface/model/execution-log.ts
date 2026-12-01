/**
 * **把一条外部任务的内部记录折成一条人读得懂的时间线。**
 *
 * ## 它替掉的东西
 *
 * 执行详情里那段「执行日志与工具观察」此前是把每一条任务事件原样 `JSON.stringify`
 * 倒进一个 `<pre>`。实测第一屏长这样：
 *
 * ```
 * [1 · 状态] {"delivery":"conversation","userId":"local","id":"2a76…","ownerSessionId":…,"ownerPid":32958,…}
 * [3 · 任务授权] {"source":"direct-user-mention","fingerprint":"1bff0dd833aa…"}
 * ```
 *
 * 一个想知道「它做了什么」的人，读到的是标识、指纹、时间戳和进程号。
 *
 * ## 折叠规则
 *
 * 一步 = 一件对人有意义的事：提交了什么、授权了没有、跑了哪个工具、结果如何。
 * 认不出的事件**不丢**，计入「已合并的流式分片」，原文仍逐条挂在所属那一步的
 * 「原始记录」里——它们是排障证据。
 *
 * ## 为什么状态要去重
 *
 * 一条真实会话里 `state` 事件有 17 条，其中大部分是同一个 `status` 的整份任务快照
 * （每次 `revision` 加一就写一条）。**按状态去重之后剩 5 条**，而那 5 条才是"这一轮
 * 经历了什么"。不去重的话，时间线本身就变成了新的噪音。
 */
import {
  interpretProviderEvent,
  record,
  toolHeadline,
  type ObservationAction,
} from './execution-log-observation.js';
import { TASK_STATUS_LABELS, type ExternalLog, type ExternalProfile } from './types.js';

export type ExecutionStepKind =
  | 'submitted'
  | 'authorization'
  | 'input'
  | 'tool'
  | 'reply'
  | 'status'
  | 'result'
  | 'merge'
  | 'error';

/** 结果只有四档：成了、砸了、还在跑、以及"就是一条记录"。 */
export type ExecutionOutcome = 'ok' | 'error' | 'running' | 'info';

export interface ExecutionDetail {
  readonly label: string;
  readonly value: string;
}
export interface ExecutionEvidence {
  readonly seq: number;
  readonly label: string;
  readonly json: string;
}
export interface ExecutionStep {
  readonly id: string;
  readonly index: number;
  readonly kind: ExecutionStepKind;
  readonly outcome: ExecutionOutcome;
  /** 折叠态那一行的主语，回答"做了什么"。 */
  readonly title: string;
  /** 折叠态右侧那枚胶囊的文字，回答"结果如何"。颜色不是唯一区分手段。 */
  readonly status: string;
  /**
   * **这一步偏离缺省了吗。**
   *
   * 缺省是"成了"。一屏十六行里十四行摆同一枚绿胶囊时，那一格已经不携带信息了——
   * 它只是在制造十四个视觉锚点，把真正该看的（这一步做了什么、哪一步砸了）压下去。
   * 因此**只有偏离缺省的才标出来**：失败、进行中、被收走、被停止。
   */
  readonly notable: boolean;
  readonly at?: number;
  /** 展开后的正文：命令输出、回答原文、指令原文。 */
  readonly body: string;
  readonly details: readonly ExecutionDetail[];
  /** 机器对账用的字段（标识 / 指纹 / 进程号 / 生命周期）落在这里，不进第一屏。 */
  readonly evidence: readonly ExecutionEvidence[];
  readonly evidenceOmitted: number;
}
export interface ExecutionLogSummary {
  readonly steps: readonly ExecutionStep[];
  /** 被合并的流式分片条数——说得出"少了什么"，而不是静悄悄少掉。 */
  readonly merged: number;
  readonly firstAt?: number;
  readonly lastAt?: number;
  readonly lastSeq: number;
}

const EVENT_LABELS: Readonly<Record<string, string>> = {
  submitted: '提交指令',
  input: '交付输入',
  state: '任务状态',
  authorization: '任务授权',
  provider: '执行流',
  result: '本轮结果',
  merge: '合入',
};
const OUTCOME_BY_STATUS: Readonly<Record<string, ExecutionOutcome>> = {
  'awaiting-authorization': 'running',
  queued: 'running',
  running: 'running',
  completed: 'ok',
  failed: 'error',
  cancelled: 'info',
  interrupted: 'info',
};
const SETTLED = new Set(['completed', 'failed', 'cancelled', 'interrupted']);
const EVIDENCE_PER_STEP = 12;
const BODY_LIMIT = 4000;
const REPLY_LIMIT = 12000;

interface Draft {
  id: string;
  kind: ExecutionStepKind;
  outcome: ExecutionOutcome;
  title: string;
  status: string;
  /** 不给即按结果推断；给了就以它为准（被停止那一档结果是中性的，但确实偏离缺省）。 */
  notable?: boolean;
  at?: number;
  body: string;
  chars: number;
  details: ExecutionDetail[];
  evidence: ExecutionEvidence[];
  evidenceOmitted: number;
  /** 入参列出了改动清单（文件改动类调用）：结束时正文只列改动的路径，不摆差异原文。 */
  changedPaths?: string;
}

export function summarizeExecutionLog(
  logs: readonly ExternalLog[],
  provider: ExternalProfile['provider'],
  taskStatus?: string,
): ExecutionLogSummary {
  const fold = new ExecutionFold(provider);
  for (const log of logs) {
    fold.take(log);
  }
  return fold.done(taskStatus);
}

class ExecutionFold {
  private readonly drafts: Draft[] = [];
  private readonly tools = new Map<string, Draft>();
  private readonly pending: ExecutionEvidence[] = [];
  private reply: Draft | undefined;
  private lastStatus: string | undefined;
  private merged = 0;
  private firstAt: number | undefined;
  private lastAt: number | undefined;
  private lastSeq = 0;

  public constructor(private readonly provider: ExternalProfile['provider']) {}

  public take(log: ExternalLog): void {
    const event = log.event;
    this.lastSeq = Math.max(this.lastSeq, log.seq);
    const at = typeof event.at === 'number' ? event.at : undefined;
    if (this.firstAt === undefined && at !== undefined) {
      this.firstAt = at;
    }
    if (at !== undefined) {
      this.lastAt = at;
    }
    const handled = this.dispatch(log, at);
    if (!handled) {
      this.merged += 1;
    }
    this.remember(log);
  }

  private dispatch(log: ExternalLog, at: number | undefined): boolean {
    const event = log.event;
    if (event.kind === 'provider') {
      return this.provided(record(event.data), at);
    }
    this.closeReply();
    if (event.kind === 'submitted') {
      return this.instruction('submitted', '提交指令', '已提交', event.text ?? '', at);
    }
    if (event.kind === 'input') {
      return this.delivered(event.text ?? '', at);
    }
    if (event.kind === 'authorization') {
      return this.authorization(record(event.data), at);
    }
    if (event.kind === 'state') {
      return this.state(record(event.data), at);
    }
    if (event.kind === 'result') {
      return this.result(record(event.data), at);
    }
    return event.kind === 'merge' ? this.merge(record(event.data), at) : false;
  }

  // ---------- 各类事件 ----------

  private instruction(
    kind: ExecutionStepKind,
    action: string,
    status: string,
    text: string,
    at: number | undefined,
  ): boolean {
    const draft = this.open(kind, at);
    draft.title = text === '' ? action : `${action} · ${headline(text)}`;
    draft.status = status;
    draft.body = clamp(text, REPLY_LIMIT);
    return true;
  }

  /**
   * **真正喂给命令行的那份输入**，与用户敲的那句话不是一回事：它把当前对话的历史快照
   * 一起拼了进去（`conversation-context.ts`），实测长到几十 KB。折叠态只说有多长。
   */
  private delivered(text: string, at: number | undefined): boolean {
    const draft = this.open('input', at);
    draft.title = '交付给 Agent 的完整输入';
    draft.status = `${text.length.toLocaleString()} 字符`;
    draft.body = clamp(text, REPLY_LIMIT);
    return true;
  }

  /**
   * 授权是**两条事件一件事**：先记下这次请求（带来源与指纹），再记下裁决。
   * 摆成两步会让用户以为授权了两次。
   */
  private authorization(data: Readonly<Record<string, unknown>>, at: number | undefined): boolean {
    const existing = this.drafts.at(-1);
    const draft =
      existing?.kind === 'authorization' && existing.status === '等待确认'
        ? existing
        : this.open('authorization', at);
    draft.title = '任务授权';
    if (typeof data.source === 'string') {
      draft.status = '等待确认';
      draft.details.push({ label: '授权来源', value: authorizationSource(data.source) });
      return true;
    }
    const allowed = data.allowed === true;
    draft.outcome = allowed ? 'ok' : 'error';
    draft.status = allowed ? '已授权' : '未授权';
    draft.body = allowed ? '' : '用户未确认本次执行，任务已停止。';
    return true;
  }

  private state(data: Readonly<Record<string, unknown>>, at: number | undefined): boolean {
    if (typeof data.queued === 'object' && data.queued !== null) {
      const queued = record(data.queued);
      return this.instruction('status', '指令入队', '排队中', String(queued.text ?? ''), at);
    }
    const status = typeof data.status === 'string' ? data.status : undefined;
    if (status === undefined || status === this.lastStatus) {
      return false;
    }
    this.lastStatus = status;
    const draft = this.open('status', at);
    draft.title = `状态 · ${TASK_STATUS_LABELS[status] ?? status}`;
    draft.status = TASK_STATUS_LABELS[status] ?? status;
    draft.outcome = OUTCOME_BY_STATUS[status] ?? 'info';
    // 被停止 / 被中断结果上是中性的，但它们确实偏离了缺省，得标出来。
    draft.notable = status === 'cancelled' || status === 'interrupted';
    if (typeof data.reason === 'string' && data.reason !== '') {
      draft.details.push({ label: '原因', value: data.reason });
    }
    return true;
  }

  private result(data: Readonly<Record<string, unknown>>, at: number | undefined): boolean {
    const status = typeof data.status === 'string' ? data.status : 'completed';
    const draft = this.open('result', at);
    draft.title = `本轮结果 · ${TASK_STATUS_LABELS[status] ?? status}`;
    draft.status = TASK_STATUS_LABELS[status] ?? status;
    draft.outcome = OUTCOME_BY_STATUS[status] ?? 'info';
    const usage = record(data.usage);
    if (typeof usage.inputTokens === 'number' && typeof usage.outputTokens === 'number') {
      draft.details.push({
        label: '用量',
        value: `↑ ${usage.inputTokens.toLocaleString()} · ↓ ${usage.outputTokens.toLocaleString()}`,
      });
    }
    if (typeof data.error === 'string' && data.error !== '') {
      draft.body = clamp(data.error, BODY_LIMIT);
    }
    return true;
  }

  private merge(data: Readonly<Record<string, unknown>>, at: number | undefined): boolean {
    const conflict = data.conflict === true;
    const draft = this.open('merge', at);
    draft.title = '合入目标分支';
    draft.outcome = conflict ? 'error' : 'ok';
    draft.status = conflict ? '有冲突' : '已合入';
    draft.body = conflict ? 'Git 现场已保留，请在任务目录中处理冲突后重试。' : '';
    return true;
  }

  // ---------- 执行流 ----------

  private provided(event: Readonly<Record<string, unknown>>, at: number | undefined): boolean {
    if (event.kind === 'text' && typeof event.text === 'string') {
      return this.replyText(event.text, at);
    }
    if (event.kind === 'error' && typeof event.message === 'string') {
      this.closeReply();
      const draft = this.open('error', at);
      draft.title = '执行异常';
      draft.outcome = 'error';
      draft.status = '失败';
      draft.body = clamp(event.message, BODY_LIMIT);
      return true;
    }
    const actions = interpretProviderEvent(this.provider, event);
    for (const action of actions) {
      this.applyTool(action, at);
    }
    return actions.length > 0;
  }

  private applyTool(action: ObservationAction, at: number | undefined): void {
    if (action.type === 'tool-start') {
      this.startTool(action.callId, action.name, action.input, at);
      return;
    }
    const draft = this.tools.get(action.callId);
    if (draft === undefined) {
      return;
    }
    if (action.type === 'tool-output') {
      draft.body = clamp(draft.body + action.text, BODY_LIMIT);
      return;
    }
    draft.outcome = action.failed ? 'error' : 'ok';
    draft.status = action.failed ? '失败' : '成功';
    const text = draft.changedPaths ?? action.text;
    if (text !== '') {
      draft.body = clamp(text, BODY_LIMIT);
    }
    this.tools.delete(action.callId);
  }

  private startTool(
    callId: string,
    name: string,
    input: Readonly<Record<string, unknown>>,
    at: number | undefined,
  ): void {
    if (this.tools.has(callId)) {
      return;
    }
    this.closeReply();
    const { action, hint } = toolHeadline(name, input);
    const draft = this.open('tool', at);
    draft.title = hint === '' ? action : `${action} · ${hint}`;
    draft.outcome = 'running';
    draft.status = '进行中';
    if (name !== '') {
      draft.details.push({ label: '工具', value: name });
    }
    if (Array.isArray(input.changes)) {
      draft.changedPaths = input.changes
        .map((change) => String(record(change).path ?? ''))
        .join('\n');
    }
    this.tools.set(callId, draft);
  }

  /** 模型正文是逐片吐的；连成一段，直到下一次工具调用或别的事件把它截断。 */
  private replyText(text: string, at: number | undefined): boolean {
    if (this.reply === undefined) {
      const draft = this.open('reply', at);
      draft.outcome = 'ok';
      draft.status = '已送达';
      this.reply = draft;
    }
    this.reply.chars += text.length;
    this.reply.body = clamp(this.reply.body + text, REPLY_LIMIT);
    return true;
  }

  private closeReply(): void {
    this.reply = undefined;
  }

  // ---------- 底座 ----------

  private open(kind: ExecutionStepKind, at: number | undefined): Draft {
    const draft: Draft = {
      id: `${kind}-${this.drafts.length + 1}`,
      kind,
      outcome: 'info',
      title: EVENT_LABELS[kind] ?? '记录',
      status: '',
      body: '',
      chars: 0,
      details: [],
      evidence: this.pending.splice(0, this.pending.length),
      evidenceOmitted: 0,
      ...(at === undefined ? {} : { at }),
    };
    this.drafts.push(draft);
    return draft;
  }

  /** 每一条原始事件都归到某一步名下；一步只留前若干条，其余报数。 */
  private remember(log: ExternalLog): void {
    const entry: ExecutionEvidence = {
      seq: log.seq,
      label: EVENT_LABELS[log.event.kind] ?? '记录',
      json: clamp(safeJson(log.event), BODY_LIMIT),
    };
    const draft = this.drafts.at(-1);
    if (draft === undefined) {
      this.pending.push(entry);
      return;
    }
    if (draft.evidence.length < EVIDENCE_PER_STEP) {
      draft.evidence.push(entry);
      return;
    }
    draft.evidenceOmitted += 1;
  }

  public done(taskStatus?: string): ExecutionLogSummary {
    const settled = taskStatus !== undefined && SETTLED.has(taskStatus);
    const steps = this.drafts.map((draft, position) => finalize(draft, position + 1, settled));
    return {
      steps,
      merged: this.merged,
      lastSeq: this.lastSeq,
      ...(this.firstAt === undefined ? {} : { firstAt: this.firstAt }),
      ...(this.lastAt === undefined ? {} : { lastAt: this.lastAt }),
    };
  }
}

/**
 * 任务已经收尾，还开着的工具标「未完成」而不是「失败」——它没有跑砸，是被收走的。
 * 摆成失败会让用户去查一个根本不存在的错误。
 */
function finalize(draft: Draft, index: number, settled: boolean): ExecutionStep {
  const stranded = settled && draft.outcome === 'running';
  const outcome = stranded ? 'info' : draft.outcome;
  const status = stranded ? '未完成' : draft.status;
  const title =
    draft.kind === 'reply' ? `Agent 回答 · ${draft.chars.toLocaleString()} 字` : draft.title;
  return {
    id: draft.id,
    index,
    kind: draft.kind,
    outcome,
    title,
    status,
    notable: notableOf(draft, outcome, stranded),
    body: draft.body,
    details: draft.details,
    evidence: draft.evidence,
    evidenceOmitted: draft.evidenceOmitted,
    ...(draft.at === undefined ? {} : { at: draft.at }),
  };
}

/** 缺省是"成了"；只有偏离缺省的那几档才值得占一枚标记。 */
function notableOf(draft: Draft, outcome: ExecutionOutcome, stranded: boolean): boolean {
  if (stranded) {
    return true;
  }
  if (draft.notable !== undefined) {
    return draft.notable;
  }
  return outcome === 'error' || outcome === 'running';
}

function authorizationSource(source: string): string {
  return source === 'direct-user-mention' ? '本人在对话中直接确认' : source;
}

function headline(text: string): string {
  const line = text.split('\n', 1)[0] ?? '';
  return line.length > 80 ? `${line.slice(0, 80)}…` : line;
}

function clamp(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}
