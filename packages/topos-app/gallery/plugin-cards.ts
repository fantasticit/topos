/**
 * 预览用的**插件描述符帧**：清单卡（带条目标记）与活动行（带活动摘要），owner 是一个中性的
 * 合成插件。形状与真实 owner 交出的逐字段同构（真实生产者的结构由各自包的用例钉住），
 * App 这一侧只认通用协议，因此预览里也只摆通用描述符。
 */
import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

export const PREVIEW_OWNER = '@fixture/preview-plugin';
export const PREVIEW_CARD_EVENT = pluginEventType(PREVIEW_OWNER, 'card');
const CARD = PREVIEW_CARD_EVENT;
const ACTIVITY = pluginEventType(PREVIEW_OWNER, 'activity');

export interface PreviewItem {
  readonly id: string;
  readonly label: string;
  readonly mark: 'done' | 'running' | 'pending' | 'blocked' | 'failed' | 'stopped';
  readonly state: string;
  readonly tags?: readonly { readonly label: string; readonly tone: string }[];
  readonly focused?: boolean;
}

const SETTLED = new Set(['done', 'failed', 'stopped']);

export function previewCardDisplay(key: string, items: readonly PreviewItem[]) {
  const settled = items.filter((item) => SETTLED.has(item.mark)).length;
  const running = settled < items.length;
  return {
    title: '任务列表',
    icon: running ? 'circle-notch' : 'check',
    tone: 'green',
    state: `${String(settled)}/${String(items.length)}`,
    initiallyExpanded: running,
    key,
    blocks: [
      {
        kind: 'items',
        items: items.map((item) => ({
          label: item.label,
          mark: item.mark,
          state: item.state,
          ...(item.tags === undefined ? {} : { tags: item.tags }),
          ...(item.focused === true ? { focused: true } : {}),
          key: `item:${item.id}`,
        })),
      },
    ],
  };
}

export interface PreviewActivity {
  readonly id: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly status: PreviewItem['mark'];
  readonly statusLabel: string;
  readonly detail?: string;
  readonly progress?: { readonly done: number; readonly total: number };
}

export function previewActivityDisplay(activity: PreviewActivity) {
  return {
    title: activity.title,
    icon: 'list-checks',
    tone: 'green',
    key: `item:${activity.id}`,
    placement: 'activity',
    correlation: { key: activity.id },
    activity: {
      kindLabel: activity.kindLabel,
      status: activity.status,
      statusLabel: activity.statusLabel,
      ...(activity.detail === undefined ? {} : { detail: activity.detail }),
      ...(activity.progress === undefined ? {} : { progress: activity.progress }),
    },
  };
}

function frameOf(seq: number, type: string, display: unknown, runId: string): ServerFrame {
  return {
    v: 2,
    runId,
    seq,
    ts: seq,
    kind: 'event',
    event: unknownAgentEvent(type, { type, display }),
  } as unknown as ServerFrame;
}

/** 清单卡与活动行折进一段转录，返回行（预览直接喂给 `Pane` / `ActiveDock`）。 */
export function previewRows(input: {
  readonly runId?: string;
  readonly cards?: readonly { readonly key: string; readonly items: readonly PreviewItem[] }[];
  readonly activities?: readonly PreviewActivity[];
  readonly before?: readonly GuiRow[];
}): readonly GuiRow[] {
  const runId = input.runId ?? 'run-preview';
  const frames = [
    ...(input.activities ?? []).map((activity, index) =>
      frameOf(index + 1, ACTIVITY, previewActivityDisplay(activity), runId),
    ),
    ...(input.cards ?? []).map((card, index) =>
      frameOf(100 + index, CARD, previewCardDisplay(card.key, card.items), runId),
    ),
  ];
  const state = frames.reduce(applyFrame, {
    ...emptyTranscript(),
    rows: [...(input.before ?? [])],
  });
  return state.rows;
}

/** 任意 owner、任意描述符的帧，按给定次序折进一段转录（多插件并存、降级态的预览用）。 */
export function displayRows(
  entries: readonly { readonly owner: string; readonly local: string; readonly display: unknown }[],
  runId = 'run-preview',
): readonly GuiRow[] {
  return entries
    .map((entry, index) =>
      frameOf(index + 1, pluginEventType(entry.owner, entry.local), entry.display, runId),
    )
    .reduce(applyFrame, emptyTranscript()).rows;
}

/** 一帧清单卡事件（逃生舱形态，直接喂 `applyFrame`）。 */
export function previewCardEvent(key: string, items: readonly PreviewItem[]) {
  return unknownAgentEvent(CARD, { type: CARD, display: previewCardDisplay(key, items) });
}

/** 整壳预览里那段对话的清单。 */
export const PREVIEW_CONVERSATION_ITEMS: readonly PreviewItem[] = [
  { id: 'w1', label: '把各类行的渲染路径列成矩阵', mark: 'running', state: '运行中' },
  {
    id: 'w2',
    label: '夜里跑一遍完整 e2e',
    mark: 'running',
    state: '运行中',
    tags: [{ label: '后台作业', tone: 'teal' }],
  },
  {
    id: 'w3',
    label: '确认要不要补 replay 接线',
    mark: 'blocked',
    state: '受阻',
    tags: [
      { label: '待处理', tone: 'amber' },
      { label: '待回复', tone: 'amber' },
    ],
  },
  { id: 'w4', label: '读一遍投影分支', mark: 'done', state: '已完成' },
];

/** 整壳预览里成员组那段对话的清单。 */
export const PREVIEW_TEAM_ITEMS: readonly PreviewItem[] = [
  { id: 't1', label: '梳理本周宏观数据', mark: 'done', state: '已完成' },
  { id: 't2', label: '解读今日盘面', mark: 'running', state: '运行中' },
  { id: 't3', label: '筛选重点个股', mark: 'pending', state: '待办' },
];

/**
 * 一张**带身份章的执行者卡**（U7 `avatar.seed` + 活动摘要 + 关联键）：合成插件派出去的那位
 * 执行者。形状与真实 owner 交出的同构，平台只认通用字段。
 */
export interface PreviewAgent {
  readonly key: string;
  readonly title: string;
  readonly seed: string;
  readonly summary: string;
  readonly status: PreviewItem['mark'];
  readonly statusLabel: string;
  readonly body?: string;
  readonly reason?: string;
}

/** 合成执行者那一类的类别词（卡上标签与活动行类别同一个词）。 */
export const PREVIEW_AGENT_KIND = '执行者';

export function previewAgentDisplay(agent: PreviewAgent) {
  return {
    title: agent.title,
    avatar: { seed: agent.seed },
    tag: PREVIEW_AGENT_KIND,
    state: agent.statusLabel,
    key: agent.key,
    summary: agent.summary,
    initiallyExpanded: agent.status === 'running',
    blocks: [
      ...(agent.reason === undefined
        ? []
        : [{ kind: 'text', text: agent.reason, format: 'callout' }]),
      ...(agent.body === undefined ? [] : [{ kind: 'text', text: agent.body, format: 'markdown' }]),
    ],
    correlation: { key: agent.key },
    activity: {
      kindLabel: PREVIEW_AGENT_KIND,
      status: agent.status,
      statusLabel: agent.statusLabel,
    },
  };
}

/** 执行者卡折进一段转录（同一个合成 owner 的 `card` 事件，帧序即数组顺序）。 */
export function previewAgentRows(
  agents: readonly PreviewAgent[],
  runId = 'run-preview',
): readonly GuiRow[] {
  return agents
    .map((agent, index) => frameOf(200 + index, CARD, previewAgentDisplay(agent), runId))
    .reduce(applyFrame, emptyTranscript()).rows;
}

/** 一帧执行者卡事件（逃生舱形态，直接喂 `applyFrame`）。 */
export function previewAgentEvent(agent: PreviewAgent) {
  return unknownAgentEvent(CARD, { type: CARD, display: previewAgentDisplay(agent) });
}
