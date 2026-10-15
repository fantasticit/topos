/**
 * 子代理的**展示描述符**（硬切 C5，design §23.9 / §23.10）：转录里那张子代理卡、活动面板里那一行、
 * 卡上的「查看执行记录」入口，都由本插件交出数据，平台通用渲染。
 *
 * 两类描述符，都是键控的（键 = 子代理标识，同键后到者整张替换、位置取首帧）：
 *
 *  - **实时卡**：开始、收尾两个时刻各发一张完整卡。本插件是唯一且有序的生产者，界面因此不再
 *    合并乱序帧。卡带活动摘要（喂活动面板）与关联键（= 工作项标识：同一件事工作项插件也报一行，
 *    平台按依赖方向只留本插件这一行），并吸收派出它的那次 `subagent_start` 工具卡。
 *  - **历史卡**：封存进报告那条会话事件，回放只读它、不问在线插件。日志里只有报告，没有任务说明与
 *    收场原因，所以历史卡只摆得出名字、终态与进模型的那段全文——与迁移前历史回放的那张卡一致；
 *    它不带活动摘要（已收尾的历史不进活动面板，也不该把总进度凭空抬高）。
 *
 * 措辞与版式逐条沿用迁移前界面的子代理卡（标题退路、摘要只取首行且截到 80 字、正文与摘要相同时
 * 不给展开、收尾即收起），对照截图见 design §23.9 的 C5 实现记录。
 */
import type { DisplayBlock, DisplayMark, ExtensionDisplay } from '@topos/core/extension';

import type { SubagentStatus } from './types.js';

/** 类别词：卡上那枚标签、活动行的类别、名字编不出来时标题的退路，三处同一个词。 */
export const SUBAGENT_KIND_LABEL = '子代理';

/** 卡头右侧的状态词。 */
export const SUBAGENT_STATE_LABELS: Readonly<Record<SubagentStatus, string>> = {
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  interrupted: '已中断',
};

/** 活动行的徽章闭集：被叫停是「已停止」，不是失败。 */
const STATUS_MARKS: Readonly<Record<SubagentStatus, DisplayMark>> = {
  running: 'running',
  completed: 'done',
  failed: 'failed',
  interrupted: 'stopped',
};

/** 标题栏那一行摘要的上限，与平台工具卡同一个数。 */
const SUMMARY_LIMIT = 80;

/** 没点专家时的身份章：与迁移前「无名专家」那一档的图标与色调相同。 */
const ANONYMOUS_IDENTITY = { icon: 'bot', tone: 'blue' } as const;

/** 执行记录入口的称呼。 */
const LOG_ENTRY = {
  label: '查看执行记录',
  title: '子代理执行记录',
  subject: '该子代理',
} as const;

/** 一段正文 → 标题栏里那一行：只取第一行，超长截断并以「…」收尾。 */
export function summaryLineOf(value: string): string | undefined {
  const line = value.split('\n')[0]?.trim() ?? '';
  if (line === '') {
    return undefined;
  }
  return line.length <= SUMMARY_LIMIT ? line : `${line.slice(0, SUMMARY_LIMIT - 1)}…`;
}

/** 一张卡要的事实。实时卡全有；历史卡只有日志里记着的那几样。 */
export interface SubagentCardFacts {
  readonly id: string;
  /** 已算好的称呼（专家的职业名，缺席即专家标识）；没点专家时缺席。 */
  readonly title?: string | undefined;
  /** 专家标识：身份章的种子。 */
  readonly expert?: string | undefined;
  readonly status: SubagentStatus;
  /** 它那份执行记录所在的派生会话。 */
  readonly childSessionId?: string | undefined;
}

export interface LiveCardFacts extends SubagentCardFacts {
  /**
   * 交给它的任务。只在开始那张卡上记下；没起来就收尾的那一名没有它——那时标题栏不摆摘要
   * （结论里可能裹着不透明标识，与历史卡同一条理由）。
   */
  readonly task?: string | undefined;
  /** 收尾时交回的结论（裸结论，不含包裹说明）。 */
  readonly conclusion?: string | undefined;
  /** 非正常收尾的原因。 */
  readonly reason?: string | undefined;
  /** 派出它的那次工具调用：卡片替它说话，那张工具卡隐藏。 */
  readonly dispatchCallId?: string | undefined;
}

function titleOf(facts: SubagentCardFacts): string {
  return facts.title === undefined || facts.title === '' ? SUBAGENT_KIND_LABEL : facts.title;
}

/** 卡头四格（标题、身份、标签、状态）与键：实时卡与历史卡共用。 */
function headOf(facts: SubagentCardFacts): ExtensionDisplay {
  const title = titleOf(facts);
  return {
    title,
    ...(facts.expert === undefined || facts.expert === ''
      ? ANONYMOUS_IDENTITY
      : { avatar: { seed: facts.expert } }),
    // 名字编不出来时标题就是类别词，那时不再并排摆同一个词。
    ...(title === SUBAGENT_KIND_LABEL ? {} : { tag: SUBAGENT_KIND_LABEL }),
    state: SUBAGENT_STATE_LABELS[facts.status],
    key: facts.id,
  };
}

function logEntryOf(facts: SubagentCardFacts): readonly DisplayBlock[] {
  return facts.childSessionId === undefined
    ? []
    : [
        {
          kind: 'derived-session',
          sessionId: facts.childSessionId,
          ...LOG_ENTRY,
          settled: facts.status !== 'running',
        },
      ];
}

/**
 * 实时卡。正文是**这一刻它那一栏里的东西**：跑着时是它领的任务，收尾后是它交回的结论（结论为空
 * 就仍是任务——失败与被中断时结论按定义可能是空的，那时任务是唯一说得出「它在干什么」的字）。
 */
export function liveCardOf(facts: LiveCardFacts): ExtensionDisplay {
  const title = titleOf(facts);
  const body =
    facts.conclusion === undefined || facts.conclusion === ''
      ? (facts.task ?? '')
      : facts.conclusion;
  const summary = facts.task === undefined ? undefined : summaryLineOf(body);
  const reason = facts.reason === undefined || facts.reason === '' ? undefined : facts.reason;
  /*
   * 正文与标题栏上已经摆出来的那一行逐字相同时不给展开（一个点开只看到刚读过那一行的箭头是
   * 骗人的）；但有收场原因时折叠区本来就要开，正文照摆。
   */
  const showBody = body !== '' && body !== title && (reason !== undefined || body !== summary);
  const blocks: DisplayBlock[] = [
    ...(reason === undefined
      ? []
      : [{ kind: 'text' as const, text: reason, format: 'callout' as const }]),
    ...(showBody ? [{ kind: 'text' as const, text: body, format: 'markdown' as const }] : []),
    ...logEntryOf(facts),
  ];
  return {
    ...headOf(facts),
    ...(summary === undefined ? {} : { summary }),
    initiallyExpanded: facts.status === 'running',
    blocks,
    correlation: { key: facts.id },
    activity: {
      kindLabel: SUBAGENT_KIND_LABEL,
      status: STATUS_MARKS[facts.status],
      statusLabel: SUBAGENT_STATE_LABELS[facts.status],
    },
    ...(facts.dispatchCallId === undefined ? {} : { absorbsToolCallId: facts.dispatchCallId }),
  };
}

/**
 * 历史卡：封存进报告事件。卡级 `status` 让卡头状态字按终态着色（与迁移前一致）。日志里的正文是**进模型上下文的全文**（含包裹说明，里面有不透明的子代理
 * 标识），所以标题栏不摆摘要——那一行会把标识常驻在屏幕上；全文只在用户主动展开时出现。
 */
export function historyCardOf(
  facts: SubagentCardFacts & { readonly text: string },
): ExtensionDisplay {
  const title = titleOf(facts);
  const blocks: DisplayBlock[] = [
    ...(facts.text === '' || facts.text === title
      ? []
      : [{ kind: 'text' as const, text: facts.text, format: 'markdown' as const }]),
    ...logEntryOf(facts),
  ];
  // 卡级状态：卡头色调与实时卡同一套，但不带活动摘要（不进活动面板、不计总进度，S-APP-18）。
  return { ...headOf(facts), status: STATUS_MARKS[facts.status], initiallyExpanded: false, blocks };
}
