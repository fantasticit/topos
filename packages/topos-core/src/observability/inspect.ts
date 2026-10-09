/**
 * 一次运行的明细（`topos-observability` design D3 / D4）。
 *
 * ## 归属靠位置推断，而这是一条要钉住的不变式
 *
 * 分段本身**不在这个文件里**：它住在 `segments.ts`，因为它有第二个消费者
 * （`replay.ts` 把一整份日志摊成它的每一次运行）。两处各写一遍分段正是本 change
 * 一直在防的事——上一轮刚为此删掉了一个模块。那里的注释写着这条推断的全部前提。
 *
 * 本模块只加一件事：前提被打破时的处置——**取最近一段，并把这件事报进 `warnings`**。
 *
 *  - 不拒绝：拒绝会让一个本可正常显示的页面直接空白；
 *  - 不默默给：一个没有标注的混合数字比没有数字更坏。
 *
 * ## 不碰 IO
 *
 * 子会话的日志由调用方读好了传进来（`InspectRunInput.children`）。子代理与成员各有
 * 自己的会话日志，只报父运行的 usage 是在骗人——派了三个专家出去的那一轮，大头全在
 * 子会话里。
 */
import { overlapsIn, scanSegment, segmentsOf, type Segment } from './segments.js';
import { addTokens, addUsage, ZERO_TOKENS } from './tokens.js';
import type {
  ChildRunUsage,
  ChildSessionLog,
  InspectRunInput,
  RunDetail,
  RunInspectWarning,
  RunToolCall,
  SessionRecords,
  TokenTotals,
} from './types.js';

/**
 * 扫出来的调用**收窄**成 `RunDetail` 要的那几个字段。
 *
 * 入参、输出字数、结果序号是回放页要的，明细页不要——多带出去就等于把两个消费者
 * 的形状焊死在一起，而这一侧的契约（`RunToolCall`）是已经在用的。
 */
function detailCallsOf(calls: ReturnType<typeof scanSegment>['toolCalls']): readonly RunToolCall[] {
  return calls.map((call) => ({
    callId: call.callId,
    name: call.name,
    seq: call.seq,
    ...(call.outcome === undefined ? {} : { outcome: call.outcome }),
    ...(call.code === undefined ? {} : { code: call.code }),
  }));
}

/** 一整份子会话日志烧掉的 token：它的每一次运行都属于这次派遣。 */
function sumSessionTokens(records: SessionRecords): TokenTotals {
  let totals = ZERO_TOKENS;
  for (const { value } of records) {
    if (value.type === 'run.settled') {
      totals = addUsage(totals, value.usage);
    }
  }
  return totals;
}

/** 一份子会话自己作证过的派生会话，用于给孙子辈标注归属依据。 */
function reportedIdsOf(records: SessionRecords): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const { value } of records) {
    if (value.type === 'extension' && value.derivedSessionId !== undefined) {
      ids.add(value.derivedSessionId);
    } else if (value.type === 'subagent.report') {
      ids.add(value.subagentId);
    }
  }
  return ids;
}

/**
 * 这条子会话在父日志里被作证过。作证按**完整派生会话标识**对（`derivedSessionId`，写入时已
 * 校验父会话就是写它的那条）；过渡期也认旧原生报告的本地标识。
 */
function attestedIn(child: ChildSessionLog, reported: ReadonlySet<string>): boolean {
  return (
    reported.has(child.sessionId) || (child.localId !== undefined && reported.has(child.localId))
  );
}

/**
 * 递归收一份子会话。
 *
 * **第一层之下不再过滤**：`report` 与否只影响标注。"这份日志属于哪次运行"的歧义
 * 只存在于父会话那一层（同一个会话可以先后跑很多次），而一份子会话的整份日志就是
 * 那一次派遣的产物。
 */
function collectChild(child: ChildSessionLog, reported: ReadonlySet<string>): ChildRunUsage {
  const grandReported = reportedIdsOf(child.records);
  const children = (child.children ?? []).map((grand) => collectChild(grand, grandReported));
  const own = sumSessionTokens(child.records);
  const total = sumSubtreeTokens(own, children);
  const matched = child.localId !== undefined && attestedIn(child, reported);
  return {
    sessionId: child.sessionId,
    ...(child.localId === undefined ? {} : { localId: child.localId }),
    attribution: matched ? 'attested' : 'caller',
    ...(own.runs === 0 ? {} : { ownTokens: own }),
    ...(total.runs === 0 ? {} : { totalTokens: total }),
    children,
  };
}

/**
 * 自己的 + 每个孩子**含派出去的**。
 *
 * 孩子那一边缺数据时**按零参与，于是这个合计是个下界**——「没有数据」不是 0
 * （design D8），这里按零算纯粹是为了不让一个孩子出问题就把整棵树的数字弄没。
 * 差额由 `unaccountedChildren` 报成 `child-unsettled`，**绝不默默吞掉**。
 */
function sumSubtreeTokens(own: TokenTotals, children: readonly ChildRunUsage[]): TokenTotals {
  return children.reduce((sum, child) => addTokens(sum, child.totalTokens ?? ZERO_TOKENS), own);
}

/**
 * 子树里缺记账的那些（design D8）。
 *
 * `ownTokens` 缺席意味着那份日志一条 `run.settled` 都没有——子代理跑到一半被掐、
 * 日志读不出来、`run.settled` 落盘失败，三种都不遥远。它被按零算进了合计，因此
 * 每一个都要报出来。**逐个报**而不是只报一条：哪一份缺了是排障要的第一个信息。
 *
 * 处置与本模块的其余告警一致——取得到的数字照给，把这件事报出来。传染式地把整棵
 * 子树的合计一起变成缺席是另一条路，不走：一个孩子出问题就让整个数字消失，而那个
 * 数字对别的孩子仍然是准的。
 */
function unaccountedChildren(
  children: readonly ChildRunUsage[],
  seq: number,
): readonly RunInspectWarning[] {
  return children.flatMap((child) => [
    ...(child.ownTokens === undefined
      ? [{ issue: 'child-unsettled' as const, seq, sessionId: child.sessionId }]
      : []),
    ...unaccountedChildren(child.children, seq),
  ]);
}

/**
 * 挑出属于这次运行的子会话。
 *
 * - 声明了 `localId` 的：**必须在段内被作证过**。同一个会话的两次运行各派生了一条
 *   会话时，这是唯一能把它们分开的东西——少了这一步，两次运行的 token 会互相串。
 *   宿主只对登记了 `attested` 的插件的派生会话给 `localId`（design §23.10）。
 * - 没声明的：按调用方担保收下。不在父日志里作证的插件只能这样。
 */
function childrenOf(
  children: readonly ChildSessionLog[],
  reported: ReadonlySet<string>,
): readonly ChildRunUsage[] {
  return children
    .filter((child) => child.localId === undefined || attestedIn(child, reported))
    .map((child) => collectChild(child, reported));
}

function warningsOf(
  records: SessionRecords,
  segments: readonly Segment[],
  segment: Segment,
  runId: string,
  children: readonly ChildRunUsage[],
): readonly RunInspectWarning[] {
  const warnings: RunInspectWarning[] = [];
  const startSeq = records[segment.startIndex]?.seq ?? 0;
  if (segments.length > 1) {
    warnings.push({ issue: 'reopened', seq: startSeq });
  }
  if (!segment.closed) {
    warnings.push({ issue: 'unsettled', seq: startSeq });
  }
  return [
    ...warnings,
    ...overlapsIn(records, segment, runId),
    ...unaccountedChildren(children, startSeq),
  ];
}

function headOf(records: SessionRecords, segment: Segment): { model?: string; profileId?: string } {
  const event = segment.opened ? records[segment.startIndex]?.value : undefined;
  if (event?.type !== 'run.model') {
    return {};
  }
  return {
    model: event.model,
    ...(event.profileId === undefined ? {} : { profileId: event.profileId }),
  };
}

function tailOf(records: SessionRecords, segment: Segment) {
  const event = segment.closed ? records[segment.endIndex]?.value : undefined;
  return event?.type === 'run.settled' ? event : undefined;
}

/**
 * 按 `runId` 取出一次运行的明细。
 *
 * 日志里根本没有这个 `runId` 时返回 `undefined`——那与「有这次运行但没记账」是两回事，
 * 不许拿一份全零的明细把两者抹平。
 */
export function inspectRun(input: InspectRunInput, runId: string): RunDetail | undefined {
  const { records } = input;
  const segments = segmentsOf(records, runId);
  const segment = segments[segments.length - 1];
  if (segment === undefined) {
    return undefined;
  }

  const scan = scanSegment(records, segment);
  const settled = tailOf(records, segment);
  const children = childrenOf(input.children ?? [], scan.attested);
  const ownTokens = settled === undefined ? undefined : addUsage(ZERO_TOKENS, settled.usage);
  const total = sumSubtreeTokens(ownTokens ?? ZERO_TOKENS, children);

  return {
    runId,
    ...headOf(records, segment),
    turns: scan.turns,
    ...(settled === undefined
      ? {}
      : {
          status: settled.status,
          steps: settled.steps,
          ...(settled.errorCode === undefined ? {} : { errorCode: settled.errorCode }),
          ...(settled.interruptedBy === undefined ? {} : { interruptedBy: settled.interruptedBy }),
        }),
    toolCalls: detailCallsOf(scan.toolCalls),
    ...(ownTokens === undefined ? {} : { ownTokens }),
    ...(total.runs === 0 ? {} : { totalTokens: total }),
    children,
    warnings: warningsOf(records, segments, segment, runId, children),
  };
}
