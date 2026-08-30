import { REPLAY_NOTICE_CODES, UNKNOWN_EVENT_TYPE } from '@topos/core/protocol';
import type { RequestFrame, ServerFrame } from '@topos/core/protocol';

import { requestOutcomeOf, requestStatusOf, type RequestOutcomeEntry } from './pending-request.js';
import type { Presentation } from './presentation.js';
import { insertRow, upsertNamed } from './transcript-rows.js';
import { applyForeign } from './transcript-foreign.js';
import { applyMember } from './transcript-member.js';
import { applySubagent } from './transcript-subagent.js';
import {
  applyWorkDelta,
  applyWorkFocus,
  withoutTaskRowOf,
  workTitleOf,
} from './transcript-work.js';
import { durationFields, isMutedNotice, noticeFields } from './notice-fields.js';
import { toolDetailKindOf } from './process-names.js';
import { toolInputFieldsOf } from './tool-input.js';

export type GuiRowKind =
  | 'text'
  | 'think'
  | 'tool'
  | 'task'
  | 'subagent'
  /**
   * 团队成员的一次执行。**与 `subagent` 分开的一类**：子代理是一次性的上下文防火墙，
   * 成员是团里的长期身份、受编排权约束。并成一类，界面就再也说不出这一行是哪一种。
   */
  | 'member'
  | 'workflow'
  | 'artifact'
  /**
   * **本端不认识的东西自己说的那张卡**（`transcript-foreign.ts`）。
   *
   * 与 `unknown` 分开：那一档是"我认不出，只能摆一行提示"，这一档是"我认不出，
   * 但它自带一份呈现描述，照着画就是了"。并成一类的话，渲染层就再也说不出这一行
   * 是该画卡还是该画提示。
   */
  | 'view'
  | 'unknown'
  | 'request'
  | 'notice';
export type GuiRowRole = 'user' | 'assistant';

export interface GuiRow {
  readonly id: string;
  readonly kind: GuiRowKind;
  readonly callId?: string | undefined;
  readonly frozen: boolean;
  readonly preview?: string | undefined;
  /**
   * 这一行代表的工作项**领的是什么活**——一句不随进展改写的标题。
   *
   * **为什么不能复用 `preview`。** 成员 / 子代理卡上的 `preview` 是双职的：起手时是任务，
   * 收到报告之后换成结论——那是卡片正确的行为（用户此刻要看的是"它得出了什么"）。
   * 但 `workTitleOf` 要的是标题，拿 `preview` 去回查，一条已报告的成员项会把整段结论
   * 当标题交出去（实测取到的是 `"结论：三条，其一……其二……其三……"`），随后被印在
   * 工具卡摘要与受阻标签上。
   *
   * 所以起手那一帧把任务另存一份在这里，**后续任何一帧都不覆盖它**。只有那两支执行者
   * 的行需要它：任务行的 `preview` 本来就是标题，回查时落回去即可。
   */
  readonly workTitle?: string | undefined;
  readonly text?: string | undefined;
  readonly seq: number;
  readonly role?: GuiRowRole | undefined;
  /**
   * 这一行**什么时候发生的**（Unix 毫秒）。
   *
   * 用户轮次取宿主构造 `QueuedInput` 时的 `at`：它是提交时刻，排队等待不会改写。
   * 助手收场行取实时 `run.finished` 帧头的 `ts`；历史轮次则由
   * `run.settled.at` 经可观测回放补回。
   *
   * **不许拿帧头的 `ts` 顶替。** 历史会话是宿主现投影出来的（`history-replay.ts`
   * 现编一份日志本），那批帧的 `ts` 是**此刻**；照抄它，昨天的对话会集体盖上今天的
   * 时刻戳。回放只认事件自带的 `at`，缺席就不摆。
   */
  readonly at?: number | undefined;
  /**
   * 这次运行的**墙钟耗时**（毫秒），取自 `run.finished` 的 `usage.wallMs`。
   *
   * 口径是**整次运行**：`loop/run.ts` 从 `run.started` 计到收场，**含工具执行时间**，
   * 不是模型请求那一段。两者在一次带十个工具调用的运行里能差几十倍，而用户等的正是
   * 前者——他要知道的是"我等了多久"，不是"模型算了多久"。
   *
   * **回放那一帧不认**：`core/session/replay.ts` 收尾时写死 `wallMs: 0`，那是投影
   * 自己的收场、不是当初那次运行的。照抄它，每一段历史回答下面都会写「0 毫秒」。
   */
  readonly durationMs?: number | undefined;
  readonly status?: string | undefined;
  readonly name?: string | undefined;
  /**
   * 这一行用的是**谁的本事**（`member.started` 的 `expert`）。
   *
   * 与 `name` 分开：成员行的 `name` 是成员名（团里的哪个位置），而同一个专家可以
   * 出现在两个位置上。只留一个的话，界面要么显示一个看不出能力的代号，要么把两个
   * 同专家的成员画成同一行。子代理没有这个问题——它匿名，`name` 直接就是专家。
   */
  readonly expert?: string | undefined;
  readonly requestType?: 'permission' | 'input' | 'unknown' | undefined;
  readonly violationKind?: string | undefined;
  readonly violationScope?: string | undefined;
  readonly accessAddress?: string | undefined;
  readonly enforcedBy?: 'policy' | 'kernel' | undefined;
  readonly toolName?: string | undefined;
  readonly choiceIds?: readonly string[] | undefined;
  /** 用户答出来的那句话。**只有答完的请求行才有**，未决的行没有结论可写。 */
  readonly answerValue?: string | undefined;
  readonly approvalScope?: 'workspace' | undefined;
  /**
   * 详情该不该当 markdown 解析。
   *
   * 同是工具行，「接收入参 12 KB」是**我们自己拼的一行状态**，模型写的正文才是
   * markdown。差别在行里说清楚，渲染层就不必去猜某段文字长得像不像正文。
   *
   * 终端输出（Bash / Grep / Glob）也走 plain：它不是 markdown，丢进渲染器会
   * 把 URL 渲成按钮、把状态码粘在芯片后面。
   */
  readonly detailKind?: 'markdown' | 'plain' | undefined;
  /**
   * 这次调用**对什么下手**，一行。来自 `tool.started` 的 `input`。
   *
   * 与 `preview` 分开：`preview` 是输出的累加器，而摘要在第一帧就定了、此后不变。
   * 混在一起的后果是输出一到就把「派的哪个专家」冲掉。
   */
  readonly summary?: string | undefined;
  /** 入参正文（JSON）。没有输出的工具靠它才有得可展开。 */
  readonly argsText?: string | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  /**
   * **非正常收尾的原因**：一句给人读的话（协议的 `subagent.status.reason` /
   * `member.status.reason`）。
   *
   * 与 `status` 分开、也与 `preview` 分开：`status` 回答"它怎么收的尾"（闭集，程序据此
   * 分支），这一句回答"为什么"（开集，只有人读得懂），而 `preview` 是它得出了什么——
   * 失败时那一栏按定义是空的。没有它，一张写着「失败」的卡上没有任何一个字说得出原因，
   * 用户与模型都据此做不了下一步（协议里那个字段存在的理由一字不差就是这一条）。
   *
   * **缺席与空串是两件事。** 帧里没写这个键 = 上游没说；写了但是空串 = 上游明确
   * 无可奉告。合成一类之后，"原因被谁悄悄丢了"这个问题在整条链上再也没有一处答得出，
   * 而它正是这次要修的毛病本身。因此投影按 `typeof event.reason === 'string'` 判，
   * 不按真值判；没有就**不写这个键**。
   */
  readonly reason?: string | undefined;
  /**
   * 产物有多大（`artifact.published` 的 `bytes`）。
   *
   * 与 `argBytes` 分开：那个是"入参正在传输"的一行状态，这个是一件已经落库的东西的
   * 大小。混用会让「接收入参 8.2 KB」和「这份文件 8.2 KB」变成同一个字段。
   */
  readonly bytes?: number | undefined;
  readonly focused?: boolean | undefined;
  /**
   * 这一行**属于哪一轮**（帧头的 `runId`），建行那一刻定死。
   *
   * 它不上屏，只回答一个问题：新到的一行该插在哪儿。上一轮派出去的成员比团长活得久，
   * 它的帧到得比下一轮还晚——没有这个字段就只能追加到末尾，而 `groupTurns` 按位置
   * 分块，那几行于是落进新的那一块。**归属由帧自己说了算**，不由"此刻是哪一轮"说了算。
   */
  readonly runId?: string | undefined;
  /**
   * 这件事**谁在干**：`self` / `job` / `subagent` / `member` / `user`
   * （协议的 `WorkItemView.assignee`，不透明分类）。
   *
   * 它必须一路带到界面：少了它，一条正在后台跑的作业和一条 agent 自己顺手记下的
   * 清单项在屏幕上长得一模一样——用户没有任何办法看出"有东西在背后跑着"。
   */
  readonly assignee?: string | undefined;
  /**
   * 模型**正在生成的入参**有多少字节（`tool.pending`）。
   *
   * 单开一个字段，是因为它是**一行状态，不是正文**。此前它被写进 `preview`，
   * 而 `preview` 同时是后续真实输出的累加器——于是没有输出的工具从头到尾显示
   * 「接收入参 0 B」，有输出的则把真输出粘在占位后面
   * （实测：`接收入参 0 B/Users/zhaoxu/.bashrc: line 8: …`）。
   *
   * **只在真的有字节时才有值**：入参一次给全的工具，`bytes` 恒为 0，
   * 那行字连信息量都没有。
   */
  readonly argBytes?: number | undefined;
  /**
   * 受阻卡在什么上（协议的 `WorkBlockedView.kind`，同样不透明）。
   *
   * 只有 `status === 'blocked'` 时有意义。没有它，界面只能画一个灰掉的"受阻"，
   * 说不出等的是人、是依赖，还是配额。
   */
  readonly blockedKind?: string | undefined;
  /**
   * 受阻时**去看哪个东西**（协议的 `WorkBlockedView.ref`）。
   *
   * 与 `blockedKind` 分开是因为它们是两个问题：那个答"为什么停着"（等依赖 / 等审批 /
   * 等回复 / 等配额，闭集，界面据此分支），这个答"停在谁身上"（开集，一个可定位的
   * 标识——等依赖时是被等那一项的 `id`，等回复时是那次请求的标识）。只留 `kind`
   * 的后果是：一条「等待依赖」的项在屏幕上只是一个不动的标记，没有任何东西说得出
   * 该去推树上的哪一项，而那正是用户此刻唯一需要知道的事。
   *
   * **它是内部标识，不是给人读的一句话**：界面拿它反查另一行、画依赖连线，屏幕上
   * 露出的仍是那一行自己的标题（`rules/user-facing-copy.md`）。
   *
   * **缺席就是缺席**：上游没给标识时不写这个键，界面才判得出"没有可定位的对象"，
   * 而不是拿一个空串去反查一条不存在的项。
   */
  readonly blockedRef?: string | undefined;
  /**
   * 这一条提示**连着重复了几次**。只有渲染层合并出来的行才有。
   *
   * 投影层不合并：它记的是事实，"发生过三次"和"发生过一次"是两回事。合并是
   * 呈现上的决定（三个几乎一样的大黄块会把正文挤没），因此值也只活在呈现层。
   */
  readonly repeats?: number | undefined;
  /**
   * 这一行**自己说它该长什么样**（`presentation.ts`）。
   *
   * 只有本端不认识的事件才有：它们没有 app 侧的专用组件可走，而通用渲染器需要的
   * 全部输入都在这一份描述里。**它是数据不是代码**——里面没有回调、没有 URL、
   * 没有原始 HTML，图标与色调都已经在读取那一步降级到闭集里了。
   */
  readonly view?: Presentation | undefined;
}

export interface TranscriptState {
  readonly rows: readonly GuiRow[];
  readonly lastSeq: number;
  /**
   * 收过的帧，键是 `运行标识#序号`（`seenKeyOf`）。
   *
   * **一帧一格，按运行分开，从不整体清空。** 序号由服务端按运行计数（每次运行从头
   * 数），所以裸序号不足以标识一帧；而此前的做法是"换了运行就把整个集合清空"，那在
   * 迟到帧面前直接判错：上一轮的帧在下一轮中途到达，集合被清空一次，此后这一轮
   * 续传重发的帧全部放行——同一段回答在屏幕上被拼出两遍（实测：`好` → `好好`）。
   */
  readonly seen: ReadonlySet<string>;
}

/**
 * 一帧的去重键。**格式只此一处**：两边各拼一次，改一个字符就会让去重悄悄失效，
 * 而失效的形态是内容翻倍，没有任何一处会报错。
 */
export function seenKeyOf(runId: string | undefined, seq: number): string {
  return `${runId ?? ''}#${seq}`;
}

export function emptyTranscript(): TranscriptState {
  return { rows: [], lastSeq: 0, seen: new Set<string>() };
}

/**
 * 收这一帧时还需要知道的事。
 *
 * `replay` 是**宿主说的**（`AgentEnvelope.replay`），界面自己判不出来：一条刚建好的
 * 会话与一条早就结束的会话，相位都是 `idle`。它今天只影响耗时——回放那一帧的
 * `wallMs` 是投影现编的 0，认了就等于给每一段历史回答写上「0 毫秒」。
 */
export interface FrameContext {
  readonly replay?: boolean;
  /** 发送端为这帧记下的时刻；回放帧不能把它当原事实时刻。 */
  readonly frameAt?: number;
}

/**
 * 收一帧，**没有额外上下文的那一版**。
 *
 * 保持两个参数不是随意的：它一路被 `frames.reduce(applyFrame, state)` 这么用，
 * 而 `reduce` 的第三个参数是下标——真给 `applyFrame` 加第三个参数，那些地方会把
 * 一个数字当成上下文喂进来。要带上下文就用 `applyFrameWith`。
 */
export function applyFrame(state: TranscriptState, frame: ServerFrame): TranscriptState {
  return applyFrameWith(state, frame, {});
}

/**
 * 这一帧属于哪一轮。**只此一处**：去重键要用它，工作项树那条并行的折叠也要用它
 * （`live-state.ts` 靠 `seenKeyOf(frameRunIdOf(frame), frame.seq)` 判"这一帧收过没有"）。
 * 两处各抠一遍的话，其中一处哪天漏了那个 `typeof` 判断，去重就会悄悄按另一个键空间走。
 */
export function frameRunIdOf(frame: ServerFrame): string | undefined {
  return typeof (frame as { runId?: unknown }).runId === 'string'
    ? (frame as { runId: string }).runId
    : undefined;
}

export function applyFrameWith(
  state: TranscriptState,
  frame: ServerFrame,
  context: FrameContext,
): TranscriptState {
  const runId = frameRunIdOf(frame);
  /*
   * **去重按"哪一轮的第几号"，一格一帧。**
   *
   * 序号由服务端按运行计数（每次运行从头数），所以键里必须有运行标识；而集合**从不
   * 清空**——上一轮的迟到帧在下一轮中途到达是常态（成员比团长活得久），换成"换了
   * 运行就清空"的话，那一刻这一轮已经收过的帧全部作废，续传一重发就再画一遍。
   *
   * 没带 `runId` 的帧（老服务端）落进同一格前缀，退回按会话去重：那是增补之前的
   * 行为，重复渲染比漏一帧更糟。
   */
  const key = seenKeyOf(runId, frame.seq);
  if (state.seen.has(key)) {
    return state;
  }
  const seen = new Set(state.seen).add(key);
  if (frame.kind === 'request') {
    return {
      lastSeq: frame.seq,
      seen,
      rows: insertRow(state.rows, requestRowOf(frame), runId),
    };
  }
  return applyEvent(
    state,
    frame.seq,
    seen,
    frame.event as { type: string } & Record<string, unknown>,
    runId,
    {
      ...context,
      ...(typeof (frame as { ts?: unknown }).ts === 'number'
        ? { frameAt: (frame as { ts: number }).ts }
        : {}),
    },
  );
}

function requestRowOf(frame: RequestFrame): GuiRow {
  const request = frame.request;
  const base: GuiRow = {
    id: frame.id,
    kind: 'request',
    seq: frame.seq,
    frozen: false,
  };
  if (request.type === 'permission') {
    return {
      ...base,
      requestType: 'permission',
      ...(request.callId === undefined ? {} : { callId: request.callId }),
      ...(request.toolName === undefined ? {} : { toolName: request.toolName }),
      violationKind: request.violation.kind,
      ...(request.violation.kind !== 'host.tool' || request.violation.scope === undefined
        ? {}
        : { violationScope: request.violation.scope }),
      ...(request.violation.kind !== 'host.tool' || request.violation.address === undefined
        ? {}
        : { accessAddress: request.violation.address }),
      ...(request.violation.enforcedBy === undefined
        ? {}
        : { enforcedBy: request.violation.enforcedBy }),
    };
  }
  if (request.type === 'input') {
    return {
      ...base,
      requestType: 'input',
      preview: request.prompt,
      ...(request.choices === undefined
        ? {}
        : { choiceIds: request.choices.map((choice) => choice.id) }),
    };
  }
  return { ...base, requestType: 'unknown' };
}

/**
 * 一行的标识。**必须带上运行标识**——序号由服务端按运行计数（每次运行从头数），
 * 而这份转录活得和会话一样久。只用 `${kind}-${seq}` 的话，第二次运行的第 2 号帧
 * 编出的思考行叫 `think-2`，第一次那条也叫 `think-2`：两条**不同的**行拿到同一个
 * React key，而 React 对重复 key 的处置是行为未定义——复用错元素、丢掉更新。
 *
 * 没带运行标识的帧（老服务端）退回原样：那种情况下 `seen` 也不按运行重置，
 * 撞号的帧根本进不来，编不出第二条同名行。
 */
function rowIdOf(runId: string | undefined, kind: string, seq: number): string {
  return runId === undefined ? `${kind}-${seq}` : `${runId}-${kind}-${seq}`;
}

/**
 * 一次调用的四种帧走**同一条归组**：它们是同一个 `callId`，
 * 先画一行"待定"再画一行"开始"会让一次调用在屏幕上变成两件事。
 * （`tool.pending` 是模型**正在生成**这次调用的入参，协议次版本 11。）
 */
const TOOL_EVENTS: ReadonlySet<string> = new Set([
  'tool.started',
  'tool.pending',
  'tool.progress',
  'tool.finished',
]);

const SUBAGENT_EVENTS: ReadonlySet<string> = new Set([
  'subagent.started',
  'subagent.status',
  'subagent.report',
]);

const MEMBER_EVENTS: ReadonlySet<string> = new Set([
  'member.started',
  'member.status',
  'member.report',
]);

function applyEvent(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: { type: string } & Record<string, unknown>,
  runId: string | undefined,
  context: FrameContext,
): TranscriptState {
  if (event.type === 'message.delta') {
    return appendDelta(state, seq, seen, event, runId);
  }
  if (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user) {
    return appendUserTurn(state, seq, seen, event, runId);
  }
  /*
   * **有些提示不占屏幕，但序号照旧记下**。
   *
   * 序号不能漏：漏了之后续传重发同一帧时，"这一帧见过没有"会答错。
   */
  if (isMutedNotice(event.code)) {
    return { rows: state.rows, lastSeq: seq, seen };
  }
  if (event.type === 'message.end') {
    return freezeText(state, seq, seen, event, runId);
  }
  /*
   * **逃生舱先接住。** 插件事件的线上类型带点号（`<插件标识>.<名字>`），core 不解释
   * 它们，解码器一律收进 `$unknown`。落到下面的兜底分支的话，正文为空、随即被
   * `rowHasSurface` 滤掉——那正是"装了插件屏幕上什么都没有"的全部原因。
   */
  if (event.type === UNKNOWN_EVENT_TYPE) {
    return applyForeign(state, seq, seen, event, runId);
  }
  if (TOOL_EVENTS.has(event.type)) {
    return upsertTool(state, seq, seen, event, runId);
  }
  if (event.type === 'work.delta') {
    return applyWorkDelta(state, seq, seen, event, runId);
  }
  if (event.type === 'work.focus') {
    return applyWorkFocus(state, seq, seen, event);
  }
  if (event.type === 'artifact.published') {
    return applyArtifact(state, seq, seen, event, runId);
  }
  /*
   * 这两支之后都要撤掉先前替这一项站着的任务行——**「一件事一张卡」横跨两个投影**，
   * 判据写在 `transcript-work.ts` 的 `withoutTaskRowOf` 上方。子代理的工作项标识就是
   * 它自己的 `id`（`plugin-subagent/registry.ts` 的 `item.id = spec.id`），成员那一支
   * 的在 `workItemId` 上。
   */
  if (SUBAGENT_EVENTS.has(event.type)) {
    return withoutTaskRowOf(applySubagent(state, seq, seen, event, runId), event.id);
  }
  // **成员走自己的一支**：两者的帧形状像，但子代理是一次性的上下文防火墙，
  // 成员是团里的长期身份——并进上面那一支，界面就再也分不出这一行是哪一种。
  if (MEMBER_EVENTS.has(event.type)) {
    return withoutTaskRowOf(applyMember(state, seq, seen, event, runId), event.workItemId);
  }
  return {
    lastSeq: seq,
    seen,
    rows: insertRow(
      state.rows,
      {
        id: rowIdOf(runId, 'unknown', seq),
        kind: knownType(event.type) ? 'notice' : 'unknown',
        seq,
        frozen: true,
        // **正文在这里接住**。此前兜底分支只造一个空行，`error.message` 当场蒸发，
        // 随后又被 `rowHasSurface` 滤掉——agent 炸了，屏幕上一个字都没有。
        ...noticeFields(event),
        ...durationFields(event, context),
      },
      runId,
    ),
  };
}

/**
 * 从会话日志恢复出来的**用户那一轮**。
 *
 * 协议里没有"用户消息"事件（那个方向的东西不由 agent 发出），投影只能把它降级成
 * 一条带码的 `notice`。这里把它认回来画成定稿的用户行——`AppTranscript` 只渲染
 * `text` 与 `tool` 两种行，留在 notice 上等于这句话在界面上不存在。
 *
 * **一定是 `frozen`**：不定稿的话，紧随其后的助手 delta 会拼进这一行
 * （`appendDelta` 认的就是"最后一行是未定稿的 text"），用户的问题和模型的回答
 * 会黏成同一个气泡。
 */
function appendUserTurn(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const text = typeof event.message === 'string' ? event.message : '';
  return {
    ...state,
    lastSeq: seq,
    seen,
    rows: insertRow(
      state.rows,
      {
        id: rowIdOf(runId, 'replay-user', seq),
        kind: 'text',
        frozen: true,
        text,
        preview: text,
        seq,
        role: 'user',
        ...(typeof event.at === 'number' && Number.isFinite(event.at) ? { at: event.at } : {}),
      },
      runId,
    ),
  };
}

/**
 * 这个通道当下那一段落在第几行；没有就是 `-1`。
 *
 * **同一通道 + 同一轮**才拼得上。协议给的不变式（`protocol/events.ts`）约束的是
 * 通道，而通道属于一次运行：上一轮的段若没定稿（`message.end` 没发、或重放时丢了），
 * 不认这一条的话，新一轮的第一条增量会被拼进上一轮那一段里——两轮在屏幕上合成一轮，
 * 而产物、任务清单这些"跟着轮次走"的东西会一起挪位。
 *
 * **帧不带运行标识时（老服务端）退回用户那一行当墙**：那时分不出轮次，而"一段助手
 * 文本不可能跨过一条用户消息"是仅剩的判据。实测：两条都不设时 `turn-scope` 与
 * `transcript-window` 三条用例当场红。
 *
 * 反过来，带了运行标识就**必须跨过用户行继续往回找**：用户可以在上一轮还没说完时就
 * 发下一句（那一句当场入队并落一行），此后上一轮每一条增量都会另起一行——一段话在
 * 屏幕上碎成几十行。
 */
function openSegmentAt(rows: readonly GuiRow[], kind: GuiRowKind, runId?: string): number {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row === undefined || (runId === undefined && row.role === 'user')) {
      return -1;
    }
    if (row.kind === kind && !row.frozen && sameRun(row, runId)) {
      return index;
    }
  }
  return -1;
}

/** 这一行是不是那一轮的。**两边有一边说不出就算是**——分不出轮次时维持旧行为。 */
function sameRun(row: GuiRow, runId: string | undefined): boolean {
  return row.runId === undefined || runId === undefined || row.runId === runId;
}

function appendDelta(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const text = typeof event.text === 'string' ? event.text : '';
  const kind: GuiRowKind = event.channel === 'reasoning' ? 'think' : 'text';
  const rows = [...state.rows];
  /*
   * **往回找这个通道最后一条未定稿的行，不是"转录里的最后一行"。**
   *
   * 协议给的不变式是「同一通道在任一时刻至多有一个未结束的文本段」
   * （`protocol/events.ts`）——它约束的是**通道**，从没说过同一段的增量在帧流上
   * 是连着的。按"最后一行"归组等于凭空加了一条更强的假设，而真实帧流里它天天不成立：
   *
   *  1. `tool.pending` 夹在思考增量之间——模型边想边开工具调用时**必然**发生；
   *  2. 思考与正文增量**逐条交替**——端点在同一条 SSE delta 里同时给 `content` 与
   *     `reasoning_content` 时，`model/openai/chunks.ts` 会按 content → reasoning
   *     各发一条，两个通道在帧流上因此逐条穿插。
   *
   * 第 2 种就是用户实测看到的形态：一段思考被切成一堆一两个字的块
   * （「思考/需要、思考/用、思考/技能」）。第 1 种更隐蔽——投影不认识的事件会落进
   * 兜底分支追加一行没有正文的行，那一行随后被 `rowHasSurface` 滤掉，**于是屏幕上
   * 看不见断点，但那一段确确实实被切开了**。
   *
   * 这也让本文件内部自洽：`freezeText` 冻结的是该通道**所有**未定稿的行，
   * 它一直是按正确的不变式写的，只有这里不是。
   */
  const at = openSegmentAt(rows, kind, runId);
  const open = at === -1 ? undefined : rows[at];
  if (open !== undefined) {
    rows[at] = { ...open, text: `${open.text ?? ''}${text}`, seq };
    return { rows, lastSeq: seq, seen };
  }
  const next = insertRow(
    rows,
    { id: rowIdOf(runId, kind, seq), kind, seq, frozen: false, text, role: 'assistant' },
    runId,
  );
  return { rows: next, lastSeq: seq, seen };
}

function freezeText(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const kind: GuiRowKind = event.channel === 'reasoning' ? 'think' : 'text';
  // **只定稿自己那一轮的段**：上一轮的收尾帧到得比下一轮晚，一律定稿会把新那一轮
  // 正在写的那一段当场封住，此后每一条增量都另起一行。
  const rows = state.rows.map((row) =>
    row.kind === kind && !row.frozen && sameRun(row, runId) ? { ...row, frozen: true, seq } : row,
  );
  return { rows, lastSeq: seq, seen };
}

/**
 * 字节数的人读形态。**不引渲染层的那一份**：转录模型是纯状态，
 * 它不该为了一个数字去依赖 React 那一侧的模块。
 */
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB'] as const;

export function formatBytes(bytes: number): string {
  let value = Math.max(bytes, 0);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? String(Math.round(value)) : value.toFixed(1)} ${BYTE_UNITS[unit] ?? 'B'}`;
}

function upsertTool(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const callId = typeof event.callId === 'string' ? event.callId : `tool-${seq}`;
  /*
   * **归组键带上 runId。**
   *
   * `callId` 只在一次响应内唯一：`@topos/core` 的 `chunks.ts` 在提供方不给 id 时
   * 合成 `topos-tool-${index}`，而 index 每一轮都从 0 开始。拿裸 `callId` 归组时，
   * 第二轮的第一个工具调用会直接覆盖第一轮那一行——新调用画在很上面的旧位置，
   * 旧调用的名字和输出被抹掉。`rowIdOf` 给别的行加 runId 前缀正是为了这件事。
   */
  const rowId = `${runId ?? ''}::${callId}`;
  const rows = [...state.rows];
  const index = rows.findIndex((row) => row.kind === 'tool' && row.id === rowId);
  const incoming = typeof event.text === 'string' ? event.text : '';
  const existing = index === -1 ? '' : (rows[index]?.preview ?? '');
  /*
   * **入参字节数不进正文。**
   *
   * 它是一行状态；`preview` 是后续真实输出的累加器。混在一起的后果实测都见到了：
   * 没有输出的工具（`work_update`、`subagent_start`）从头到尾显示「接收入参 0 B」，
   * 有输出的把真输出粘在占位后面。字节数因此进自己的字段，且**只在真的有字节时**
   * 才有值——入参一次给全的工具，`bytes` 恒为 0（帧埋点实测）。
   */
  const pending = event.type === 'tool.pending';
  const bytes = typeof event.bytes === 'number' ? event.bytes : 0;
  const fromInput = toolInputFieldsOf(event, index === -1 ? undefined : rows[index], {
    /*
     * **回查走 `workTitleOf`，不在这里认 `task-` 一种形状。**
     *
     * 派给成员 / 子代理的工作项不建任务行（`transcript-work.ts` 的
     * `REPRESENTED_BY_OWN_CARD`：同一件事只出一张卡），代表它的是成员行 / 子代理行。
     * 只认任务行的话，那些项的 `work_update` 摘要会退回"查不到就摆标识"的兜底
     * （`tool-input.ts` 的 `named`），屏幕上就是「wi-9f3c21 → 已完成」。
     */
    workTitle: (id) => workTitleOf(rows, id),
    expertName: (id) =>
      rows.find((row) => row.kind === 'subagent' && row.id === `subagent-${id}`)?.name,
  });
  const next: GuiRow = {
    id: rowId,
    kind: 'tool',
    ...fromInput,
    // `callId` 保持原样：审批卡片靠它挂到对应的工具行上。
    callId,
    seq,
    frozen: event.type === 'tool.finished',
    // 入参那一帧一个字都不写正文：它没有正文可写。
    preview: pending ? existing : `${existing}${incoming}`.slice(0, 200),
    /*
     * **砸了的调用要在行上说得出来。**
     *
     * `tool.finished` 一直带着 `status`（`loop/pipeline.ts` 逐帧写），而这里此前一个
     * 字都没读——一次失败的调用和一次顺利的在屏幕上长得一模一样。
     *
     * **只记失败那一档。** `ok` 也写进去的话，`processState` 认不出这个枚举、原样
     * 吐回，于是每一张工具卡的标题栏后面都跟一个英文 `ok`——一屏噪音，还恰好把
     * 真正该扎眼的那一档淹掉。
     *
     * 它同时是「派出专家那张卡该不该让位」的判据（`transcript-groups.ts` 的
     * `dispatchToolIds`）：没派成的那一次没有子代理行接手，工具行是它唯一的痕迹。
     */
    ...(event.status === 'error' ? { status: 'failed' } : {}),
    ...(pending && bytes > 0 ? { argBytes: bytes } : {}),
    detailKind: toolDetailKindOf(event.name),
    ...(typeof event.name === 'string' ? { name: event.name } : {}),
  };
  if (index === -1) {
    return { rows: insertRow(rows, next, runId), lastSeq: seq, seen };
  }
  rows[index] = { ...rows[index], ...next, frozen: rows[index]?.frozen === true || next.frozen };
  return { rows, lastSeq: seq, seen };
}

/**
 * 一件产物落成转录里的一行。**位置即归属**：它出现在产出它的那一轮里。
 *
 * 此前桌面端根本不消费这个事件（命令行早就消费了），产物一律从资料库按会话查出来再
 * 整批挂到最后一个助手块上——那按定义就是"永远跟着最新一轮"，用户看到的是上一轮的
 * 文件在这一轮又出现一遍。
 *
 * 行标识取产物标识：**同一件只一行**。重连重放会把同一条 `artifact.published` 再送
 * 一遍，而按 `seq` 去重挡不住它（重放帧走的是另一个 `runId`）。
 */
function applyArtifact(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  const view = typeof event.artifact === 'object' && event.artifact !== null ? event.artifact : {};
  const artifact = view as Record<string, unknown>;
  const id = typeof artifact.id === 'string' ? artifact.id : '';
  if (id === '') {
    return { rows: state.rows, lastSeq: seq, seen };
  }
  return {
    rows: upsertNamed(
      state.rows,
      {
        id: `artifact-${id}`,
        kind: 'artifact',
        seq,
        frozen: true,
        name: typeof artifact.name === 'string' ? artifact.name : id,
        ...(typeof artifact.bytes === 'number' ? { bytes: artifact.bytes } : {}),
        ...(typeof artifact.locator === 'string' ? { locator: artifact.locator } : {}),
      },
      runId,
    ),
    lastSeq: seq,
    seen,
  };
}

/**
 * 这一帧画不画得出来。认不出的落进 `unknown`，随后被 `rowHasSurface` 滤掉。
 * `context.pressure` 单列：它既不叫 `notice` 也不以 `run.` 开头，而它恰恰**最不该
 * 被滤掉**——此前宿主一直在发、屏幕上一个字都没有，且没有一处会报错。
 */
const KNOWN_EVENT_TYPES: ReadonlySet<string> = new Set(['notice', 'error', 'context.pressure']);

function knownType(type: string): boolean {
  return type.startsWith('run.') || type.startsWith('work.') || KNOWN_EVENT_TYPES.has(type);
}

export function mergeFrameBatch(
  state: TranscriptState,
  frames: readonly ServerFrame[],
): TranscriptState {
  return frames.reduce(applyFrame, state);
}

export function visibleRows(
  rows: readonly GuiRow[],
  start: number,
  windowSize: number,
): readonly GuiRow[] {
  return rows.slice(start, start + windowSize);
}

/**
 * 取**末尾**那一窗。
 *
 * 转录此前用的是 `visibleRows(rows, 0, 50)`——窗口钉在开头，于是超过五十行的
 * 对话里，模型后面说的每一个字都不显示，而滚动条还在往下走。新内容长在尾部，
 * 窗口就得在尾部。
 *
 * 与 `visibleRows` 分开而不是改它的默认参数：那一份是"从第几行起取几行"的
 * 通用切片（分页用得上），这一份表达的是"只保留最近的 N 行"，两句话不一样。
 */
export function windowRows(rows: readonly GuiRow[], windowSize: number): readonly GuiRow[] {
  return windowSize >= rows.length ? rows : rows.slice(rows.length - windowSize);
}

export function surfaceRows(rows: readonly GuiRow[]): readonly GuiRow[] {
  return rows.filter(rowHasSurface);
}

export function projectRequestRow(
  row: GuiRow,
  ctx: {
    readonly pendingIds: readonly string[];
    readonly outcomes: Readonly<Record<string, RequestOutcomeEntry>>;
  },
): GuiRow {
  if (row.kind !== 'request') {
    return row;
  }
  const status = requestStatusOf(row, ctx);
  if (status === 'pending') {
    return { ...row, frozen: false, status: 'pending' };
  }
  // 答案值随状态一起投进行里：卡片要显示"用户选了什么"，而它只拿得到这一行。
  const outcome = requestOutcomeOf(ctx.outcomes[row.id]);
  const answer = outcome?.value;
  return {
    ...row,
    frozen: true,
    ...(status === undefined ? {} : { status }),
    ...(answer === undefined ? {} : { answerValue: answer }),
    ...(outcome?.approvalScope === undefined ? {} : { approvalScope: outcome.approvalScope }),
  };
}

function rowHasSurface(row: GuiRow): boolean {
  if (row.kind === 'request') {
    return true;
  }
  /*
   * **带着耗时的那一行留着。**
   *
   * 顺利收场的 `run.finished` 没有正文（`runFinishedFields` 对 `ok` 返回空），从前
   * 就在这里被滤掉，而这一整段的墙钟只有它说得出。留下它不等于让它占屏幕：
   * `assistantSurface` 那一层认得出"只带耗时、没有正文"的行并跳过它，耗时由这一段
   * 的块尾统一摆出来。
   */
  if (row.durationMs !== undefined) {
    return true;
  }
  if (row.kind === 'text' || row.kind === 'think') {
    return !row.frozen || (row.text ?? row.preview ?? '').trim() !== '';
  }
  /*
   * **工具行只要存在就看得见**，哪怕一个字节的输出都没有。
   *
   * 此前靠那行「接收入参 N B」占位撑着，占位一去掉，`work_update` 这类没有输出的
   * 调用会整行消失——用户连"它调了什么"都看不到。标题本身就是内容（「任务列表」
   * 「派出专家」），不需要正文来证明自己发生过。
   *
   * 挂在工具行上的审批也靠这一条：宿主行不可见时它挂不上去（`AppTranscript`）。
   */
  if (row.kind === 'tool') {
    return true;
  }
  /*
   * 产物行的正文就是**它的名字**——没有 `preview` 也没有 `text`，兜底那条会把它滤掉，
   * 而那正是"这一轮产出了什么"唯一的痕迹。
   */
  if (row.kind === 'artifact') {
    return true;
  }
  /*
   * **派出去的人只要存在就看得见**，哪怕这一刻还不知道它领了什么活。
   *
   * 协议里子代理与成员的三帧**都带定位信息**，理由写得一字不差：断线续传后才接上来的
   * 消费者**可能从未见过开始帧**（`protocol/subagent.ts`、`protocol/member.ts`）。
   * 而开始帧是唯一带任务与名字的那一帧——按"有没有正文"过滤的话，那种情况下整行连同
   * 它的转圈一起从屏幕上消失，用户看到的是「没有人在跑」。这与工具行那一条同一个判断：
   * 标题与状态本身就是这张卡要说的全部，不需要正文来证明自己发生过。
   */
  if (row.kind === 'subagent' || row.kind === 'member') {
    return true;
  }
  /*
   * 自带呈现描述的那一行**正文就是那张卡本身**：标题、状态、几块内容都在 `view` 里，
   * 而 `text` / `preview` 一个字都没有。按"有没有正文"过滤的话，插件画得最用心的那种
   * 情形反而整行消失——恰好与它存在的理由相反。
   */
  if (row.kind === 'view') {
    return true;
  }
  return (row.preview ?? row.text ?? '').trim() !== '';
}

export type TranscriptBlock =
  | { readonly kind: 'user'; readonly row: GuiRow }
  | { readonly kind: 'assistant'; readonly rows: readonly GuiRow[] };

export function groupTurns(rows: readonly GuiRow[]): readonly TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  for (const row of rows) {
    if (row.role === 'user') {
      blocks.push({ kind: 'user', row });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.kind === 'assistant') {
      blocks[blocks.length - 1] = { kind: 'assistant', rows: [...last.rows, row] };
    } else {
      blocks.push({ kind: 'assistant', rows: [row] });
    }
  }
  return blocks;
}
