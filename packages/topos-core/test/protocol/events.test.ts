import { describe, expect, it } from 'vitest';

import {
  AGENT_EVENT_TYPES,
  RUN_STATUSES,
  TOOL_KINDS,
  UNKNOWN_EVENT_TYPE,
  emptyUsage,
  isAgentEventType,
  isKnownAgentEvent,
  isSuccessfulRun,
  isUnknownAgentEvent,
  unknownAgentEvent,
} from '@/protocol/events';
import type { AgentEvent, AgentEventType, ArtifactView, RunStatus, Usage } from '@/protocol/events';
import type { MemberEvent } from '@/protocol/member';
import type { SubagentEvent } from '@/protocol/subagent';
import type { WorkItemView } from '@/protocol/work';

describe('protocol/events 事件面', () => {
  it('覆盖运行、消息、工具、通知与错误五类事件', () => {
    expect([...AGENT_EVENT_TYPES]).toEqual([
      'run.started',
      'run.finished',
      'message.delta',
      // 文本段的显式结束信号（次版本 3）：界面据它冻结，不再靠"标识变了"反推。
      'message.end',
      'tool.started',
      // 模型正在生成这次调用的入参（次版本 11）：写大文件的那几分钟不再是一整段静默。
      'tool.pending',
      // 工具执行进度（次版本 3）：长命令不再是一整段静默。
      'tool.progress',
      'tool.finished',
      // 交付面的两个事件（次版本 6）：产出即可见，取代关系显式落到线上。
      'artifact.published',
      'artifact.superseded',
      // 事前的上下文临近提醒（次版本 7）：请求发出之前给宿主一个决策窗口。
      'context.pressure',
      // 工作项树的增量同步与焦点（次版本 8）：全量重发是每步都要付的成本。
      'work.delta',
      'work.focus',
      // 子代理的三类事件（次版本 9）：开始 / 状态变更 / 报告，层级由 parentId 表达。
      'subagent.started',
      'subagent.status',
      'subagent.report',
      // 团队成员的三类事件（次版本 12）：成员跑起来了就必须在界面上存在，
      // 定位靠「成员名 + 工作项标识」——它们本身就是这次执行的键。
      'member.started',
      'member.status',
      'member.report',
      // 成员进度（次版本 31）：外部 Agent 跑起来之后"此刻在做什么"，只发给界面。
      'member.progress',
      'notice',
      'error',
    ]);
  });

  it('isAgentEventType 只认协议内的事件名', () => {
    expect(isAgentEventType('tool.started')).toBe(true);
    expect(isAgentEventType('tool.exploded')).toBe(false);
  });

  it('工具事件的 kind 是枚举，不是自由文本', () => {
    expect([...TOOL_KINDS]).toEqual(['read', 'write', 'exec', 'search', 'skill', 'ask', 'other']);
  });

  it('工具事件携带 callId 与 kind，起止可配对', () => {
    const started: AgentEvent = {
      type: 'tool.started',
      callId: 'call-1',
      kind: 'exec',
      name: 'shell',
    };
    const finished: AgentEvent = {
      type: 'tool.finished',
      callId: 'call-1',
      kind: 'exec',
      name: 'shell',
      status: 'ok',
      durationMs: 12,
    };

    expect(started.type === 'tool.started' && started.callId).toBe('call-1');
    expect(finished.type === 'tool.finished' && finished.callId).toBe('call-1');
  });
});

describe('protocol/events 运行结局', () => {
  it('六种结局都在枚举内', () => {
    expect([...RUN_STATUSES]).toEqual([
      'ok',
      'error',
      'interrupted',
      'max_turns',
      // truncated 是次版本增补（design D9）：输出撞上长度上限被截断，
      // 既不是完成、也不是出错、更不是轮次耗尽。
      'truncated',
      // unknown_stop 同为次版本增补：端点回了一个本端不认识的终止原因。
      // 它与「端点什么都没回」不是一回事——后者仍是错误，而这里模型确实答完了。
      'unknown_stop',
    ]);
  });

  it.each<[RunStatus, boolean]>([
    ['ok', true],
    ['error', false],
    ['interrupted', false],
    // max_turns 是"伪成功"：轮次耗尽而任务未完成，绝不能与 ok 混同
    ['max_turns', false],
    // truncated 同理，且更隐蔽：截出来的半段往往看着是完整的
    ['truncated', false],
    // unknown_stop 也不是成功：认不出终止原因时，"输出可能被截断"这条无法排除
    ['unknown_stop', false],
  ])('isSuccessfulRun(%s) === %s', (status, expected) => {
    expect(isSuccessfulRun(status)).toBe(expected);
  });

  it('每一个非 ok 的终态都各自成立，没有一个是"等价于 error"的别名', () => {
    // 断言的是这张表**穷尽且互不相等**：日后若有人把某两态合并（例如让
    // unknown_stop 直接落成 error），这里立刻红。终态的价值全在于彼此可分。
    expect(new Set(RUN_STATUSES).size).toBe(RUN_STATUSES.length);
    expect(RUN_STATUSES.filter(isSuccessfulRun)).toEqual(['ok']);
  });

  it('判成功的依据是「等于 ok」而非「不等于 error」——旧端遇到未知状态才会安全地判为非成功', () => {
    const unknownToOldEnds = 'some.future.status' as RunStatus;

    expect(isSuccessfulRun(unknownToOldEnds)).toBe(false);
  });
});

/**
 * 消费者视角的穷尽 switch。
 *
 * 这个函数就是"加了逃生舱之后穷尽性检查还在不在"的活证据：
 * `default` 分支把 `event` 收窄成 `never` 再喂给 `assertNever`——
 * 一旦 `KnownAgentEvent` 里多出一个成员而这里没跟着加 case，`pnpm typecheck` 立刻报错。
 * 若逃生舱当初把 `type` 放宽成 `string`，这里就永远编译得过，漏改再也无人提醒。
 */
function assertNever(value: never): never {
  throw new Error(`未覆盖的事件分支：${JSON.stringify(value)}`);
}

/** 一份最小的产物视图。本文件只关心事件的判别与穷尽，形状细节在 artifact-events 里钉。 */
const sampleArtifactView: ArtifactView = {
  id: 'art-2',
  name: 'report.pdf',
  kind: 'document',
  mediaType: 'application/pdf',
  bytes: 1,
  digest: 'd',
  createdAt: 1,
  labels: [],
  origin: { runId: 'run-1' },
  locator: 'l',
};

/** 一份最小的工作项视图。形状细节在 work-events 里钉，这里只关心判别与穷尽。 */
const sampleWorkItemView: WorkItemView = {
  id: 'w-1',
  title: '写基准',
  status: 'in_progress',
  scope: 'session',
  assignee: 'self',
};

/**
 * 两个只为摘要服务的小助手。
 *
 * 把 `??` 从下面那个 switch 里挪出来是有意的：那个函数的分支数**只会随协议增补
 * 继续涨**，而圈复杂度上限是硬的。缺省值的处理与"覆盖了哪些事件"无关，
 * 放在这里既不掩盖任何分支，也不占那份预算。
 */
const countOf = (list: readonly unknown[] | undefined): number => (list ?? []).length;
const labelOf = (id: string | undefined): string => id ?? '-';

/**
 * 「起了一个 agent」那两组（子代理、成员）单独一支。
 *
 * 抽出去**不是为了好看**：主 switch 的分支数只会随协议增补继续涨，而次版本 12
 * 加进来的三个成员事件当场把它顶穿了圈复杂度上限。**正确反应不是关掉那条规则、
 * 也不是把几支合并成一句糊弄过去的摘要**，而是按"这两组是同一类东西"把它们
 * 拆成自己的穷尽判定——两半各留一个 `assertNever`，将来哪一半多出一个类型，
 * 仍然是编译期立刻红，一处都没放松。
 */
type CrewEvent = SubagentEvent | MemberEvent;

/**
 * 判据是判别值的前缀。它是一个**未经编译器验证**的断言，但没有放松任何东西：
 * 将来 `member.*` / `subagent.*` 下多出一个类型，若它进了对应的联合，
 * `summarizeCrew` 的 `assertNever` 就不再是 `never`；若它没进，
 * `summarizeRest` 那一半会红。两条路都通向编译错误。
 */
const isCrewEvent = (event: AgentEvent): event is CrewEvent =>
  event.type.startsWith('subagent.') || event.type.startsWith('member.');

function summarizeCrew(event: CrewEvent): string {
  switch (event.type) {
    case 'subagent.started':
      return `subagent.started:${event.expert}`;
    // 成员的摘要报的是**成员名**而不是专家名：同一个专家可以出现在两个位置上，
    // 报专家就分不清是哪个成员在干——这正是成员事件比子代理多带一个字段的理由。
    case 'member.started':
      return `member.started:${event.member}`;
    // 进度只答"此刻在做什么"，没有状态可报。
    case 'member.progress':
      return `member.progress:${event.member}`;
    // 四者都带终态，同一句摘要够用。
    case 'subagent.status':
    case 'subagent.report':
    case 'member.status':
    case 'member.report':
      return `${event.type}:${event.status}`;
    default:
      return assertNever(event);
  }
}

const summarize = (event: AgentEvent): string =>
  isCrewEvent(event) ? summarizeCrew(event) : summarizeRest(event);

function summarizeRest(event: Exclude<AgentEvent, CrewEvent>): string {
  switch (event.type) {
    case 'run.started':
      return 'run.started';
    case 'run.finished':
      return `run.finished:${event.status}`;
    // 两者都按通道定位（`message.end` 的定位依据正是 channel 而非标识），摘要同形。
    case 'message.delta':
    case 'message.end':
      return `${event.type}:${event.channel}`;
    case 'tool.started':
      return `tool.started:${event.name}`;
    case 'tool.progress':
      return `tool.progress:${event.callId}`;
    case 'tool.pending':
      return `tool.pending:${event.name}`;
    case 'tool.finished':
      return `tool.finished:${event.status}`;
    case 'artifact.published':
      return `artifact.published:${event.artifact.id}`;
    case 'artifact.superseded':
      return `artifact.superseded:${event.by}`;
    case 'context.pressure':
      return `context.pressure:${event.thresholdRatio}`;
    case 'work.delta':
      return `work.delta:${countOf(event.changed)}`;
    case 'work.focus':
      return `work.focus:${labelOf(event.id)}`;
    case 'notice':
      return `notice:${event.level}`;
    case 'error':
      return `error:${event.error.code}`;
    case UNKNOWN_EVENT_TYPE:
      // 未知事件降级成一行通用提示，界面不崩。
      return `unknown:${event.unknownType}`;
    default:
      return assertNever(event);
  }
}

/** 模拟"将来又新增了一种已知事件类型"。 */
type EventWithNewKind = AgentEvent | { readonly type: 'brand.new' };

/**
 * 逃生舱没有废掉穷尽检查的**编译期证据**。
 *
 * 联合体多出一个成员后，同一套 case 就不再穷尽，`default` 里的 `event` 也就不是 `never`，
 * `assertNever` 的入参必然报错——下面这条 `@ts-expect-error` 正是靠这个错误才成立。
 * 哪天逃生舱把 `type` 放宽成了 `string`，穷尽检查失效、这里不再报错，
 * `@ts-expect-error` 自身就会变成错误，`pnpm typecheck` 立刻红。
 */
function summarizeStale(event: EventWithNewKind): string {
  switch (event.type) {
    case 'run.started':
    case 'run.finished':
    case 'message.delta':
    case 'message.end':
    case 'tool.started':
    case 'tool.progress':
    case 'tool.finished':
    case 'artifact.published':
    case 'artifact.superseded':
    case 'context.pressure':
    case 'work.delta':
    case 'work.focus':
    case 'subagent.started':
    case 'subagent.status':
    case 'subagent.report':
    case 'notice':
    case 'error':
    case UNKNOWN_EVENT_TYPE:
      return event.type;
    default:
      // @ts-expect-error 'brand.new' 没被覆盖，event 不是 never——这正是我们要的报错
      return assertNever(event);
  }
}

describe('protocol/events 未知事件逃生舱', () => {
  it('逃生舱原样保留整个未知载荷，含它自己的 type', () => {
    const raw = { type: 'plugin.chart.rendered', chartId: 'c-1', nested: { deep: [1, 2] } };

    const event = unknownAgentEvent(raw.type, raw);

    expect(event).toEqual({
      type: UNKNOWN_EVENT_TYPE,
      unknownType: 'plugin.chart.rendered',
      payload: raw,
    });
  });

  it('保留名不算已知类型，两个守卫互补', () => {
    const unknown: AgentEvent = unknownAgentEvent('plugin.x', { type: 'plugin.x' });
    const known: AgentEvent = { type: 'run.started', runId: 'run-1' };

    expect(isAgentEventType(UNKNOWN_EVENT_TYPE)).toBe(false);
    expect([isUnknownAgentEvent(unknown), isKnownAgentEvent(unknown)]).toEqual([true, false]);
    expect([isUnknownAgentEvent(known), isKnownAgentEvent(known)]).toEqual([false, true]);
  });

  it('穷尽 switch 覆盖全部已知类型与逃生舱，无一落到 assertNever', () => {
    const events: AgentEvent[] = [
      { type: 'run.started', runId: 'run-1' },
      { type: 'run.finished', status: 'ok', usage: emptyUsage() },
      { type: 'message.delta', channel: 'answer', text: 'x' },
      { type: 'message.end', channel: 'answer' },
      { type: 'tool.started', callId: 'c1', kind: 'exec', name: 'shell' },
      { type: 'tool.pending', callId: 'c1', name: 'Write', bytes: 4096 },
      { type: 'tool.progress', callId: 'c1', text: '› 12 passed' },
      { type: 'tool.finished', callId: 'c1', kind: 'exec', name: 'shell', status: 'ok' },
      { type: 'artifact.published', artifact: sampleArtifactView },
      { type: 'artifact.superseded', id: 'art-1', by: 'art-2' },
      {
        type: 'context.pressure',
        estimatedTokens: 168_000,
        limitTokens: 200_000,
        thresholdRatio: 0.8,
        thresholdTokens: 160_000,
      },
      { type: 'work.delta', changed: [sampleWorkItemView] },
      { type: 'work.focus', id: 'w-1' },
      // 根子代理不带 parentId，子代理带——层级就在帧里，界面不必反推。
      { type: 'subagent.started', id: 'sa-1', expert: 'researcher', mode: 'one-shot', task: 't' },
      { type: 'subagent.status', id: 'sa-2', parentId: 'sa-1', status: 'running' },
      { type: 'subagent.report', id: 'sa-2', parentId: 'sa-1', status: 'completed', summary: 's' },
      // 成员不带父标识，带的是它认领的那一项——层级长在工作项树上，帧里不放第二份。
      { type: 'member.started', member: '排版', workItemId: 'w-2', expert: 'writer', task: 't' },
      { type: 'member.status', member: '排版', workItemId: 'w-2', status: 'running' },
      {
        type: 'member.report',
        member: '排版',
        workItemId: 'w-2',
        status: 'completed',
        summary: 's',
      },
      { type: 'member.progress', member: '排版', workItemId: 'w-2', note: '在读一个文件' },
      { type: 'notice', level: 'warn', message: 'm' },
      { type: 'error', error: { code: 'E', message: 'm' } },
      unknownAgentEvent('plugin.x', { type: 'plugin.x' }),
    ];

    expect(events.map(summarize)).toEqual([
      'run.started',
      'run.finished:ok',
      'message.delta:answer',
      'message.end:answer',
      'tool.started:shell',
      'tool.pending:Write',
      'tool.progress:c1',
      'tool.finished:ok',
      'artifact.published:art-2',
      'artifact.superseded:art-2',
      'context.pressure:0.8',
      'work.delta:1',
      'work.focus:w-1',
      'subagent.started:researcher',
      'subagent.status:running',
      'subagent.report:completed',
      'member.started:排版',
      'member.status:running',
      'member.report:completed',
      'member.progress:排版',
      'notice:warn',
      'error:E',
      'unknown:plugin.x',
    ]);
    expect(events.map((event) => event.type)).toEqual([...AGENT_EVENT_TYPES, UNKNOWN_EVENT_TYPE]);
  });

  it('联合体多出一个成员时，原来的穷尽 switch 会落到 assertNever 并抛错', () => {
    expect(summarizeStale({ type: 'run.started', runId: 'run-1' })).toBe('run.started');
    expect(() => summarizeStale({ type: 'brand.new' })).toThrow('未覆盖的事件分支');
  });

  it('判别值集合 = 已知类型 + 逃生舱，缺一个键就编译不过', () => {
    // Record<AgentEventType, …> 是编译期约束：新增已知类型而漏登记，这里立刻红。
    const labels: Readonly<Record<AgentEventType, string>> = {
      'run.started': '开始',
      'run.finished': '结束',
      'message.delta': '消息',
      'message.end': '消息收尾',
      'tool.started': '工具开始',
      'tool.pending': '工具入参生成中',
      'tool.progress': '工具进度',
      'tool.finished': '工具结束',
      'artifact.published': '产物已发布',
      'artifact.superseded': '产物被取代',
      'context.pressure': '上下文临近上限',
      'work.delta': '工作项增量',
      'work.focus': '工作项焦点',
      'subagent.started': '子代理开始',
      'subagent.status': '子代理状态变更',
      'subagent.report': '子代理报告',
      'member.started': '成员开始',
      'member.status': '成员状态变更',
      'member.report': '成员报告',
      'member.progress': '成员进度',
      notice: '通知',
      error: '错误',
      [UNKNOWN_EVENT_TYPE]: '未知',
    };

    const expected: string[] = [...AGENT_EVENT_TYPES, UNKNOWN_EVENT_TYPE];

    expect(Object.keys(labels).sort()).toEqual(expected.sort());
  });
});

describe('protocol/events 用量统计', () => {
  it('Usage 覆盖输入/输出/缓存读写/轮次/墙钟六项', () => {
    const usage: Usage = emptyUsage();

    expect(usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 0,
      wallMs: 0,
    });
  });

  it('emptyUsage 每次返回独立对象，累加互不污染', () => {
    const a = emptyUsage();
    const b = emptyUsage();
    a.inputTokens = 10;

    expect(b.inputTokens).toBe(0);
  });
});
