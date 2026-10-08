/**
 * **一条卡在依赖上的成员项，从活跃条目浮坞点过去必须落在它自己那张卡上。**
 *
 * 面板给"这条会话一行都没建过"的项拼 `task-<workId>` 当锚点（`active-dock.ts` 的
 * `dockItemOfWork`）——那一档的降级是诚实的：那一项确实不在这段对话里。
 *
 * 但成员 / 子代理那两档曾经**永远**落进这一档：转录侧只看 `assignee` 就把任务行撤了，
 * 而代表它们的成员卡要等 `member.started`，那一帧要等前置就绪才发。于是屏幕上既没有
 * 任务行也没有成员卡，点面板得到的是「该条目不在当前对话记录中」——**而它就在当前
 * 会话里**，用户被告知了一件与事实相反的事。
 *
 * 判据落在**结构**上，不落在措辞上（`topos/no-presentation-assertion`）：面板那一行的
 * 锚点必须能在真实转录 DOM 里查到，且点下去不出现"找不到"的标记。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { activeDockViewOf } from '@/features/conversation/model/activity/active-dock.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';
import type { WorkItemView } from '@topos/plugin-work/wire';
import { unknownAgentEvent } from '@topos/core/protocol';
import { WORK_DELTA_EVENT } from '@topos/plugin-work/wire';

afterEach(cleanup);

beforeEach(() => {
  // 面板要以展开形态呈现，不是窄栏那枚徽章。
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: 1600,
  });
});

/** 树上两项：前置还在跑，后继派给了团队成员、卡在这条依赖上。 */
const DEP: WorkItemView = {
  id: 'wi-dep',
  title: '收集资料',
  status: 'in_progress',
  scope: 'session',
  assignee: 'self',
};

const BLOCKED_MEMBER: WorkItemView = {
  id: 'wi-blocked',
  title: '撰写第二稿',
  status: 'blocked',
  scope: 'session',
  assignee: 'topos.team.member',
  dependsOn: ['wi-dep'],
  blocked: { kind: 'awaiting-dependency', ref: 'wi-dep' },
};

const TREE: readonly WorkItemView[] = [DEP, BLOCKED_MEMBER];

/** 线上真实形状：树先发一帧增量，`member.started` 因为前置没就绪而始终不发。 */
function rowsOfTree(): readonly GuiRow[] {
  const frame = {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: unknownAgentEvent(WORK_DELTA_EVENT, { type: WORK_DELTA_EVENT, added: TREE }),
  } as never as ServerFrame;
  return applyFrame(emptyTranscript(), frame).rows;
}

describe('卡在依赖上的成员项：面板锚点落在它自己那张卡上', () => {
  it('面板给它的锚点指着一条真实存在的转录行', () => {
    const rows = rowsOfTree();
    const item = activeDockViewOf(rows, TREE).items.find((each) => each.workId === 'wi-blocked');

    expect(item).toBeDefined();
    // 判据是"这一行真的在"，不是"锚点长什么样"——拼法是面板自己的事。
    expect(rows.map((row) => row.id)).toContain(item?.rowId);
  });

  it('那条锚点在真实转录 DOM 里查得到', () => {
    const rows = rowsOfTree();
    render(
      <TranscriptPane transcript={{ rows, lastSeq: 1, seen: new Set() }} session={undefined} />,
    );
    const item = activeDockViewOf(rows, TREE).items.find((each) => each.workId === 'wi-blocked');

    expect(document.querySelector(`[data-dock-target="${item?.rowId}"]`)).not.toBeNull();
  });

  it('点面板上那一行不会落到「不在当前对话记录中」那一档', () => {
    const rows = rowsOfTree();
    render(
      <TranscriptPane transcript={{ rows, lastSeq: 1, seen: new Set() }} session={undefined} />,
    );
    render(<ActiveDock rows={rows} tree={TREE} />);
    const item = activeDockViewOf(rows, TREE).items.find((each) => each.workId === 'wi-blocked');
    const dockRow = document.querySelector(`[data-dock-row="${item?.rowId}"]`);
    expect(dockRow).not.toBeNull();

    const target = document.querySelector(`[data-dock-target="${item?.rowId}"]`) as HTMLElement;
    target.scrollIntoView = () => undefined;
    fireEvent.click(dockRow as HTMLElement);

    expect(document.querySelector('[data-dock-row-missing]')).toBeNull();
  });
});
