/**
 * 会话日志 → 使用统计的**纯折叠**（`topos-observability` design D6）。
 *
 * 两条铁律，破一条这一整块就白写：
 *
 *  1. **不碰 IO**。签名只吃事件数组。聚合逻辑一旦和文件遍历长在一起，「连续天数
 *     怎么算」就只能靠造一棵临时目录树来测，而那种用例在算错的时候照样绿。
 *  2. **`mergeStats` 必须可结合**。跨会话与跨工作区的折叠是 `reduce`，不可结合的
 *     合并函数会让"先合 A B 再合 C"与"先合 B C 再合 A"给出不同总数——而两个总数
 *     都看着很正常，没有任何东西会报错。所以「连续天数」这种非线性的量**不合并，
 *     合并完从日历重算**。
 */
import { TURN_NOTICE_CODES } from '../loop/types.js';
import type { SessionEvent, ToolCallRecord } from '../session/types.js';

import { dayKeyOf, longestStreakOf } from './calendar.js';
import type {
  CountMap,
  DayKey,
  FoldStatsOptions,
  ModelStat,
  RankEntry,
  SessionRecords,
  SessionStats,
  TokenStats,
} from './types.js';

/**
 * 技能工具的名字。
 *
 * **这是一处刻意的重复**：常量住在 `src/tools/skill.ts` 的工具定义里且没有转出，
 * 而本模块不该为了读一个名字去依赖工具层的实现（那条依赖会把整个工具层拖进
 * `@topos/core/observability` 这个要求零运行时依赖的窄入口）。
 *
 * 改名那天这里会漏统计，不报错、不崩。守着这一条的是 `test/observability/stats.test.ts`
 * 的「技能表认的就是 `Skill` 工具自报的名字」——它从 `createSkillTool({...}).name` 取
 * 那个名字，两边一旦不同就红。**依赖只在用例里，不在实现里。**
 */
const SKILL_TOOL_NAME = 'Skill';

// ── 计数表的原语 ──────────────────────────────────────────────────────────

function bump(counts: Map<string, number>, key: string, by = 1): void {
  counts.set(key, (counts.get(key) ?? 0) + by);
}

function freeze(counts: Map<string, number>): CountMap {
  return Object.fromEntries(counts);
}

/** 逐键相加。整数加法可结合，因此合并的结合律**来自这里**。 */
function mergeCounts(left: CountMap, right: CountMap): CountMap {
  const merged: Record<string, number> = { ...left };
  for (const [key, count] of Object.entries(right)) {
    merged[key] = (merged[key] ?? 0) + count;
  }
  return merged;
}

/** 计数表的总数。「技能调用总数」「工具调用总数」都是它。 */
export function totalOf(counts: CountMap): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

function byCountThenName(left: RankEntry, right: RankEntry): number {
  if (left.count !== right.count) {
    return right.count - left.count;
  }
  if (left.name === right.name) {
    return 0;
  }
  return left.name < right.name ? -1 : 1;
}

/**
 * 计数表 → 排行。
 *
 * 排序是**全序**（次数降序、同次数按名字升序）：名字互不相同，所以不存在"看运气"
 * 的并列，合并顺序也就改不动排行的样子。
 */
export function rankOf(counts: CountMap, limit?: number): readonly RankEntry[] {
  const entries = Object.entries(counts).map(([name, count]) => ({ name, count }));
  entries.sort(byCountThenName);
  return limit === undefined ? entries : entries.slice(0, limit);
}

// ── 折叠 ──────────────────────────────────────────────────────────────────

interface Accumulator {
  turns: number;
  user: number;
  assistant: number;
  settledRuns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  since: number | undefined;
  firstTurnAt: number | undefined;
  lastTurnAt: number | undefined;
  reports: number;
  failedToolCalls: number;
  readonly models: Map<string, ModelStat>;
  readonly calendar: Map<DayKey, number>;
  /** 日键 → 那天烧掉多少 token。只由 `run.settled` 填，见 `SessionStats.tokenCalendar`。 */
  readonly tokenCalendar: Map<DayKey, number>;
  readonly tools: Map<string, number>;
  readonly skills: Map<string, number>;
  readonly experts: Map<string, number>;
  readonly runStatuses: Map<string, number>;
  readonly runErrorCodes: Map<string, number>;
  readonly toolErrorCodes: Map<string, number>;
}

function createAccumulator(): Accumulator {
  return {
    turns: 0,
    user: 0,
    assistant: 0,
    settledRuns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    since: undefined,
    firstTurnAt: undefined,
    lastTurnAt: undefined,
    reports: 0,
    failedToolCalls: 0,
    models: new Map(),
    calendar: new Map(),
    tokenCalendar: new Map(),
    tools: new Map(),
    skills: new Map(),
    experts: new Map(),
    runStatuses: new Map(),
    runErrorCodes: new Map(),
    toolErrorCodes: new Map(),
  };
}

/** `run.model` 的索引：`run.settled` 只带 `runId`，模型名得回头去它那里配。 */
function indexModels(records: SessionRecords): Map<string, string> {
  const byRun = new Map<string, string>();
  for (const { value } of records) {
    if (value.type === 'run.model') {
      byRun.set(value.runId, value.model);
    }
  }
  return byRun;
}

function modelSlot(acc: Accumulator, model: string): ModelStat {
  const existing = acc.models.get(model);
  if (existing !== undefined) {
    return existing;
  }
  const created: ModelStat = {
    model,
    runs: 0,
    settledRuns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  acc.models.set(model, created);
  return created;
}

/** 技能名只从 `Skill` 调用的入参来。认不出的**不猜**——它仍是一次工具调用，仅此而已。 */
function skillNameOf(call: ToolCallRecord): string | undefined {
  if (call.name !== SKILL_TOOL_NAME || typeof call.input !== 'object' || call.input === null) {
    return undefined;
  }
  const name = (call.input as Record<string, unknown>).name;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

function absorbAssistant(acc: Accumulator, calls: readonly ToolCallRecord[]): void {
  acc.assistant += 1;
  for (const call of calls) {
    bump(acc.tools, call.name);
    const skill = skillNameOf(call);
    if (skill !== undefined) {
      bump(acc.skills, skill);
    }
  }
}

/**
 * 日历的时间轴**只认轮次留痕**（design D0）。
 *
 * 这是一条**设计决定，不是对现状的观察**。D0 那张表当初的实测是「只有 `topos.turn.*`
 * 带 `at`」，但那只是动手前的快照：本 change 落地的 `run.settled` 就无条件带 `at`
 * （`loop/run.ts`），而 `absorbSettled` 也确实在读它——只不过读来算 `TokenStats.since`
 * 那个起算日，不是日历。
 *
 * 两个来源就是两份真相，而两份真相迟早对不上。所以别的事件哪怕带了 `at`，也不进
 * 日历、不进最长时长。
 */
function absorbNotice(
  acc: Accumulator,
  event: Extract<SessionEvent, { type: 'session.notice' }>,
  offset: number,
): void {
  const { code, at } = event;
  const isTurnMark = code === TURN_NOTICE_CODES.started || code === TURN_NOTICE_CODES.ended;
  if (!isTurnMark) {
    return;
  }
  if (code === TURN_NOTICE_CODES.started) {
    acc.turns += 1;
  }
  if (at === undefined) {
    return;
  }
  if (code === TURN_NOTICE_CODES.started) {
    bump(acc.calendar, dayKeyOf(at, offset));
  }
  acc.firstTurnAt = acc.firstTurnAt === undefined ? at : Math.min(acc.firstTurnAt, at);
  acc.lastTurnAt = acc.lastTurnAt === undefined ? at : Math.max(acc.lastTurnAt, at);
}

function absorbSettled(
  acc: Accumulator,
  event: Extract<SessionEvent, { type: 'run.settled' }>,
  modelByRun: ReadonlyMap<string, string>,
  /** 时区偏移：日键按用户所在的那一天切，与 `absorbNotice` 用的是同一个。 */
  offset: number,
): void {
  const { usage } = event;
  acc.settledRuns += 1;
  acc.inputTokens += usage.inputTokens;
  acc.outputTokens += usage.outputTokens;
  acc.cacheReadTokens += usage.cacheReadTokens;
  acc.cacheWriteTokens += usage.cacheWriteTokens;
  if (event.at !== undefined) {
    acc.since = acc.since === undefined ? event.at : Math.min(acc.since, event.at);
    /*
     * **按天记 token**：热力图问的是"哪天烧得多"，而 `calendar` 问的是"哪天开过工"
     * ——一天十轮小问答与一天一次长任务，轮次一样、token 差两个数量级。
     *
     * 与总量卡片保持同一口径：输入、输出、缓存读、缓存写都是模型实际处理的 token。
     * 若日账排除缓存，缓存命中率高的模型会让热力图显著小于同页总量，用户无法对账。
     */
    bump(
      acc.tokenCalendar,
      dayKeyOf(event.at, offset),
      usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
    );
  }
  bump(acc.runStatuses, event.status);
  if (event.errorCode !== undefined) {
    bump(acc.runErrorCodes, event.errorCode);
  }
  const model = modelByRun.get(event.runId);
  if (model === undefined) {
    return;
  }
  const slot = modelSlot(acc, model);
  acc.models.set(model, {
    ...slot,
    settledRuns: slot.settledRuns + 1,
    inputTokens: slot.inputTokens + usage.inputTokens,
    outputTokens: slot.outputTokens + usage.outputTokens,
    cacheReadTokens: slot.cacheReadTokens + usage.cacheReadTokens,
    cacheWriteTokens: slot.cacheWriteTokens + usage.cacheWriteTokens,
  });
}

/**
 * 一条工具结果。
 *
 * 判据是 `isError === true && code !== undefined`，**与 `@topos/doctor` 的
 * `attributeSessionFailures` 逐字一致**——同一份日志上两个消费者给出不同的失败分布，
 * 是最能误导人的那种不一致，而且不会有任何东西报错。
 *
 * 只看 `code` 不行：`ToolResult` 的类型允许 `{ ok: true, code }`，`loop/step.ts` 原样
 * 搬运。那样一来「错误码之和 ≤ 失败条数」会**反号**，而那个差额本来的含义是
 * 「认得出错了、认不出错在哪一类」。
 *
 * 更彻底的做法是把 `ToolResultEvent` 改成按 `isError` 判别的联合，让这里编译红；
 * 那要跨三个包动 `session/types.ts`，另起一轮。
 */
function absorbToolResult(
  acc: Accumulator,
  event: Extract<SessionEvent, { type: 'tool.result' }>,
): void {
  if (event.isError !== true) {
    return;
  }
  acc.failedToolCalls += 1;
  if (event.code !== undefined) {
    bump(acc.toolErrorCodes, event.code);
  }
}

interface FoldContext {
  readonly modelByRun: ReadonlyMap<string, string>;
  readonly offset: number;
}

function absorb(acc: Accumulator, event: SessionEvent, ctx: FoldContext): void {
  switch (event.type) {
    case 'user.message':
      acc.user += 1;
      break;
    case 'assistant.message':
      absorbAssistant(acc, event.toolCalls ?? []);
      break;
    case 'tool.result':
      absorbToolResult(acc, event);
      break;
    case 'session.notice':
      absorbNotice(acc, event, ctx.offset);
      break;
    case 'run.model': {
      const slot = modelSlot(acc, event.model);
      acc.models.set(event.model, { ...slot, runs: slot.runs + 1 });
      break;
    }
    case 'run.settled':
      absorbSettled(acc, event, ctx.modelByRun, ctx.offset);
      break;
    case 'subagent.report':
      acc.reports += 1;
      if (event.expert !== undefined) {
        bump(acc.experts, event.expert);
      }
      break;
    default:
      break;
  }
}

function tokensOf(acc: Accumulator): TokenStats {
  const base = {
    runs: acc.settledRuns,
    inputTokens: acc.inputTokens,
    outputTokens: acc.outputTokens,
    cacheReadTokens: acc.cacheReadTokens,
    cacheWriteTokens: acc.cacheWriteTokens,
  };
  return acc.since === undefined ? base : { ...base, since: acc.since };
}

function finalize(acc: Accumulator, sessions: number): SessionStats {
  const calendar = freeze(acc.calendar);
  const tokenCalendar = freeze(acc.tokenCalendar);
  const span =
    acc.firstTurnAt === undefined || acc.lastTurnAt === undefined
      ? 0
      : acc.lastTurnAt - acc.firstTurnAt;
  return {
    sessions,
    turns: acc.turns,
    messages: { user: acc.user, assistant: acc.assistant },
    tokens: tokensOf(acc),
    models: Object.fromEntries(acc.models),
    calendar,
    tokenCalendar,
    longestStreakDays: longestStreakOf(Object.keys(calendar)),
    longestSessionMs: span,
    tools: freeze(acc.tools),
    skills: freeze(acc.skills),
    subagents: { reports: acc.reports, experts: freeze(acc.experts) },
    failures: {
      runStatuses: freeze(acc.runStatuses),
      runErrorCodes: freeze(acc.runErrorCodes),
      toolErrorCodes: freeze(acc.toolErrorCodes),
      failedToolCalls: acc.failedToolCalls,
    },
  };
}

/** 空统计，也是 `mergeStats` 的单位元。 */
export function emptyStats(): SessionStats {
  return finalize(createAccumulator(), 0);
}

/**
 * 折叠**一份会话日志**。
 *
 * 一次调用对应一个会话（`sessions` 因此是 0 或 1）：跨会话累加是 `mergeStats` 的活。
 * 把几个会话的日志拼成一个数组喂进来会让「最长单次时长」把好几次会话连成一段——
 * 那个数字看着完全正常。
 *
 * 子代理与成员的日志要不要算进「会话数」，由调用方决定传不传（它们与用户开的对话
 * 住在同一个目录里，见 `composition/subagent.ts` 的 `isChildSessionId`）。
 */
export function foldStats(records: SessionRecords, options: FoldStatsOptions = {}): SessionStats {
  const acc = createAccumulator();
  const ctx: FoldContext = {
    modelByRun: indexModels(records),
    offset: options.timeZoneOffsetMinutes ?? 0,
  };
  for (const { value } of records) {
    absorb(acc, value, ctx);
  }
  return finalize(acc, records.length > 0 ? 1 : 0);
}

// ── 合并 ──────────────────────────────────────────────────────────────────

function mergeTokens(left: TokenStats, right: TokenStats): TokenStats {
  const base = {
    runs: left.runs + right.runs,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
    cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
  };
  const sinces = [left.since, right.since].filter((at): at is number => at !== undefined);
  return sinces.length === 0 ? base : { ...base, since: Math.min(...sinces) };
}

function mergeModelStat(left: ModelStat, right: ModelStat): ModelStat {
  return {
    model: left.model,
    runs: left.runs + right.runs,
    settledRuns: left.settledRuns + right.settledRuns,
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
    cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
  };
}

function mergeModels(
  left: Readonly<Record<string, ModelStat>>,
  right: Readonly<Record<string, ModelStat>>,
): Readonly<Record<string, ModelStat>> {
  const merged: Record<string, ModelStat> = { ...left };
  for (const [model, stat] of Object.entries(right)) {
    const existing = merged[model];
    merged[model] = existing === undefined ? stat : mergeModelStat(existing, stat);
  }
  return merged;
}

/**
 * 合并两份统计。**可结合**——这是跨工作区折叠（`reduce`）的正确性前提。
 *
 * 逐项都是加法、取最小、取最大这类可结合的运算，**唯独连续天数不是**：它从合并后的
 * 日历现算。两份各自不连续的日志合起来可能连成一整段，而任何「取两边最大值」的写法
 * 都会漏掉那一段且不会报错。
 */
export function mergeStats(left: SessionStats, right: SessionStats): SessionStats {
  const calendar = mergeCounts(left.calendar, right.calendar);
  // 与 `calendar` 一样是逐键相加；连续天数只从 `calendar` 算，token 那份不参与。
  const tokenCalendar = mergeCounts(left.tokenCalendar, right.tokenCalendar);
  return {
    sessions: left.sessions + right.sessions,
    turns: left.turns + right.turns,
    messages: {
      user: left.messages.user + right.messages.user,
      assistant: left.messages.assistant + right.messages.assistant,
    },
    tokens: mergeTokens(left.tokens, right.tokens),
    tokenCalendar,
    models: mergeModels(left.models, right.models),
    calendar,
    longestStreakDays: longestStreakOf(Object.keys(calendar)),
    longestSessionMs: Math.max(left.longestSessionMs, right.longestSessionMs),
    tools: mergeCounts(left.tools, right.tools),
    skills: mergeCounts(left.skills, right.skills),
    subagents: {
      reports: left.subagents.reports + right.subagents.reports,
      experts: mergeCounts(left.subagents.experts, right.subagents.experts),
    },
    failures: {
      runStatuses: mergeCounts(left.failures.runStatuses, right.failures.runStatuses),
      runErrorCodes: mergeCounts(left.failures.runErrorCodes, right.failures.runErrorCodes),
      toolErrorCodes: mergeCounts(left.failures.toolErrorCodes, right.failures.toolErrorCodes),
      failedToolCalls: left.failures.failedToolCalls + right.failures.failedToolCalls,
    },
  };
}
