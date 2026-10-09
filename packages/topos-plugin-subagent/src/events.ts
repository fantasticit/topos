/**
 * 报告事件：子代理的结论进父代理上下文的那一条**会话事件**（硬切 C5，design §23.3）。
 *
 * 线上类型 `plugin.<pluginKey>.report`（`./wire.ts`），内核不认识它的任何字段。它进模型靠的是
 * **写入时内联封存的模型投影**，不是在线投影器：插件停用、甚至整个包被删，这条事件照样按当初
 * 封存的那一份进入模型，「模型可见即已记录」由事件自己的字节回答。进模型的全文（含包裹说明）由
 * `renderSubagentReport` 写进载荷的 `text`，投影逐字搬运同一段，一个字都不拼。
 *
 * 同一条事件还封存三样平台据以算账与呈现的事实：
 *
 *  - `uiPresentation`：历史卡（`historyCardOf`），回放只读它；
 *  - `derivedSessionId`：为这名子代理的派生会话作证，它的用量算进父会话写这条事件的那一段运行；
 *  - `metric`：资料页「Agent · 子代理共 N 次」那张排行卡计的一次（标签 = 专家）。
 */
import type { ExtensionDisplay, ExtensionEvent } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

import { historyCardOf } from './presentation.js';
import type { SubagentReport } from './types.js';
import { SUBAGENT_DISPATCH_METRIC, SUBAGENT_REPORT_EVENT } from './wire.js';

export { SUBAGENT_REPORT_EVENT };

/** 载荷：进模型的精确全文，以及观察面要的那几样结构化事实。 */
export interface SubagentReportPayload extends Readonly<Record<string, unknown>> {
  readonly text: string;
  readonly subagentId: string;
  readonly status: SubagentReport['status'];
  readonly expert?: string;
  /** 完整产出的定位符（发生过溢出时）。结构化落点，不靠解析正文枚举。 */
  readonly locator?: string;
}

export type SubagentReportEvent = Omit<ExtensionEvent, 'extType' | 'payload'> & {
  readonly extType: typeof SUBAGENT_REPORT_EVENT;
  readonly payload: SubagentReportPayload;
};

export interface ReportEventInput {
  readonly payload: SubagentReportPayload;
  /** 这名子代理的派生会话：作证指向它，执行记录入口读它。 */
  readonly childSessionId: string;
  /** 已算好的称呼（专家的职业名，缺席即专家标识）。 */
  readonly title?: string | undefined;
  readonly at?: number | undefined;
}

export function subagentReportEvent(input: ReportEventInput): SubagentReportEvent {
  const { payload } = input;
  return {
    type: 'extension',
    extType: SUBAGENT_REPORT_EVENT,
    payload,
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: { kind: 'message', role: 'user', content: [{ kind: 'text', text: payload.text }] },
    },
    uiPresentation: {
      version: 1,
      kind: 'descriptor',
      descriptor: historyCardOf({
        id: payload.subagentId,
        title: input.title,
        expert: payload.expert,
        status: payload.status,
        childSessionId: input.childSessionId,
        text: payload.text,
      }),
    },
    derivedSessionId: input.childSessionId,
    metric:
      payload.expert === undefined
        ? { key: SUBAGENT_DISPATCH_METRIC }
        : { key: SUBAGENT_DISPATCH_METRIC, label: payload.expert },
    ...(input.at === undefined ? {} : { at: input.at }),
  };
}

/** 读出一条记录里的报告载荷；不是报告事件、或载荷不成形时回 `undefined`。 */
export function subagentReportPayloadOf(event: {
  readonly type: string;
}): SubagentReportPayload | undefined {
  if (event.type !== 'extension') {
    return undefined;
  }
  const extension = event as ExtensionEvent;
  const payload = extension.payload as Partial<SubagentReportPayload>;
  return extension.extType === SUBAGENT_REPORT_EVENT &&
    typeof payload.text === 'string' &&
    typeof payload.subagentId === 'string'
    ? (payload as SubagentReportPayload)
    : undefined;
}

/** 诊断页的状态词：回报这件事的结局，与卡片上的运行状态是两套说法。 */
const REPORT_OUTCOME_LABELS: Readonly<Record<SubagentReport['status'], string>> = {
  completed: '已交付',
  failed: '未完成',
  interrupted: '已中止',
};

/** 诊断页说明行里那一截正文：只取首行，按显示上限截断。 */
const DETAIL_LIMIT = 96;

function detailLineOf(text: string): string {
  const line = text.split('\n')[0]?.trim() ?? '';
  return line.length <= DETAIL_LIMIT ? line : `${line.slice(0, DETAIL_LIMIT - 1)}…`;
}

/**
 * 诊断页与轨迹页共用的那一份描述。诊断页一行是「专家 · 结局 · 正文首行」，标签「子代理回报」；
 * 不点专家时如实说「通用子代理」，不拿那串标识充数。全文进展开区。
 */
export function subagentReportDisplayOf(payload: SubagentReportPayload): ExtensionDisplay {
  const line = detailLineOf(payload.text);
  return {
    title: payload.expert ?? '通用子代理',
    tag: '子代理回报',
    summary: REPORT_OUTCOME_LABELS[payload.status],
    ...(line === '' ? {} : { state: line }),
    blocks: [{ kind: 'text', text: payload.text, format: 'plain' }],
  };
}

/** 观察面只搬运事件里已经持久化的字段；`owner` 由运行时按投影注册者填写。 */
export function subagentReportReplayEntry(event: SubagentReportEvent): ReplayEntryContent {
  return {
    kind: 'presented',
    eventType: 'extension',
    extType: SUBAGENT_REPORT_EVENT,
    owner: '',
    display: subagentReportDisplayOf(event.payload),
  };
}
