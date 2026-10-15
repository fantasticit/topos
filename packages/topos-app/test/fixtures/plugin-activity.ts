/**
 * 中性合成 owner 的**插件描述符帧**夹具：活动行（`plugin.<key>.activity`，只喂活动面板）与
 * 清单卡（`plugin.<key>.card`，转录里一张通用 `PresentationCard`）。不点名任何真实插件；
 * 帧按逃生舱形态构造，折进转录走的是生产里同一条 `applyFrame`。
 */
import { unknownAgentEvent, type ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { activityAnchorOf } from '@/features/conversation/ui/transcript/plugin-card-context.js';

export const FIXTURE_OWNER = '@fixture/ledger';

export interface FixtureActivity {
  readonly key: string;
  readonly owner?: string;
  readonly title?: string;
  readonly kindLabel?: string;
  readonly status?: string;
  readonly statusLabel?: string;
  readonly detail?: string;
  readonly progress?: unknown;
  readonly correlation?: string;
  readonly tags?: readonly unknown[];
}

export interface FixtureItem {
  readonly key: string;
  readonly label: string;
  readonly mark?: string;
  readonly focused?: boolean;
}

export interface FixtureCard {
  readonly key: string;
  readonly owner?: string;
  readonly title?: string;
  readonly items: readonly FixtureItem[];
  /** 缺省展开。 */
  readonly initiallyExpanded?: boolean;
}

export function activityDisplayOf(one: FixtureActivity) {
  return {
    title: one.title ?? `条目 ${one.key}`,
    key: one.key,
    placement: 'activity',
    ...(one.correlation === undefined ? {} : { correlation: { key: one.correlation } }),
    activity: {
      kindLabel: one.kindLabel ?? '合成条目',
      ...(one.status === undefined ? {} : { status: one.status }),
      ...(one.statusLabel === undefined ? {} : { statusLabel: one.statusLabel }),
      ...(one.detail === undefined ? {} : { detail: one.detail }),
      ...(one.progress === undefined ? {} : { progress: one.progress }),
      ...(one.tags === undefined ? {} : { tags: one.tags }),
    },
  };
}

export function cardDisplayOf(card: FixtureCard) {
  return {
    title: card.title ?? '合成清单',
    key: card.key,
    initiallyExpanded: card.initiallyExpanded ?? true,
    blocks: [
      {
        kind: 'items',
        items: card.items.map((item) => ({
          label: item.label,
          ...(item.mark === undefined ? {} : { mark: item.mark }),
          ...(item.focused === true ? { focused: true } : {}),
          key: item.key,
        })),
      },
    ],
  };
}

export function pluginFrameOf(
  seq: number,
  type: string,
  display: unknown,
  runId = 'r1',
): ServerFrame {
  return {
    v: 2,
    runId,
    seq,
    ts: seq,
    kind: 'event',
    event: unknownAgentEvent(type, { type, display }),
  } as unknown as ServerFrame;
}

export function activityFrameOf(seq: number, one: FixtureActivity, runId?: string): ServerFrame {
  return pluginFrameOf(
    seq,
    pluginEventType(one.owner ?? FIXTURE_OWNER, 'activity'),
    activityDisplayOf(one),
    runId,
  );
}

export function cardFrameOf(seq: number, card: FixtureCard, runId?: string): ServerFrame {
  return pluginFrameOf(
    seq,
    pluginEventType(card.owner ?? FIXTURE_OWNER, 'card'),
    cardDisplayOf(card),
    runId,
  );
}

/** 一串帧折进一段转录（可接在已有的行后面）。 */
export function rowsOfFrames(
  frames: readonly ServerFrame[],
  before: readonly GuiRow[] = [],
): readonly GuiRow[] {
  return frames.reduce(applyFrame, { ...emptyTranscript(), rows: [...before] }).rows;
}

/** 活动行折进转录，帧序即数组顺序。 */
export function activityRows(
  activities: readonly FixtureActivity[],
  before: readonly GuiRow[] = [],
): readonly GuiRow[] {
  return rowsOfFrames(
    activities.map((one, index) => activityFrameOf(index + 1, one)),
    before,
  );
}

/** 活动行在面板与转录卡上共用的那条锚点。 */
export function fixtureAnchorOf(key: string, owner = FIXTURE_OWNER): string {
  return activityAnchorOf(owner, key);
}
