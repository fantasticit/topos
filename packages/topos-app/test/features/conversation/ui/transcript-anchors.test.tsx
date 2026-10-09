/**
 * 转录给可导航的行带上锚点（`data-dock-target`）。**行级，不是卡级**：
 * 见 `openspec/changes/topos-active-dock/design.md` D4。
 *
 * 插件的键控清单卡（`PresentationCard`）把多条条目装进一张卡、`TeamBoard` 把成段的
 * `member` 行聚合成一张团队卡——锚点必须挂在**每一行自己渲染出来的节点**上，
 * 不能挂在聚合卡上，否则同一张卡里的每一行都会滚到同一处，面板的逐行导航
 * 当场失效（3.4 的变异检验就是钉这一条）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyBoard } from '@/features/conversation/model/activity/team-board-data.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';
import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { activityAnchorOf } from '@/features/conversation/ui/transcript/plugin-card-context.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { presentationOf, type Presentation } from '@/shared/lib/presentation.js';
import { pluginEventType } from '@topos/plugin-contract';

import {
  FIXTURE_OWNER,
  fixtureAnchorOf,
  pluginFrameOf,
  rowsOfFrames,
} from '../../../fixtures/plugin-activity.js';

afterEach(cleanup);

describe('同一张插件清单卡里的多条条目，各自查得到自己的锚点', () => {
  it('两条带键的条目按平台生成的锚点查到两个不同的节点，都不是卡片本身', () => {
    const view = presentationOf({
      title: '合成清单',
      blocks: [
        {
          kind: 'items',
          items: [
            { label: '第一项', mark: 'pending', key: 'item:w1' },
            { label: '第二项', mark: 'running', key: 'item:w2' },
          ],
        },
      ],
    }) as Presentation;
    const anchorOf = (key: string) => activityAnchorOf('@fixture/ledger', key);
    render(<PresentationCard view={view} anchorOf={anchorOf} />);

    const first = document.querySelector(`[data-dock-target="${anchorOf('item:w1')}"]`);
    const second = document.querySelector(`[data-dock-target="${anchorOf('item:w2')}"]`);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
    expect(first?.hasAttribute('data-dock-card-targets')).toBe(false);
  });
});

describe('团队卡内的 member 行按标识查得到', () => {
  it('成员卡带着自己那一行的锚点', () => {
    const rows: readonly GuiRow[] = [
      {
        id: 'member-a1',
        kind: 'member',
        seq: 1,
        frozen: false,
        name: '侦查手',
        expert: 'researcher',
        status: 'running',
      },
    ];
    render(<TeamBoard rows={rows} board={emptyBoard()} />);

    expect(document.querySelector('[data-dock-target="member-a1"]')).not.toBeNull();
  });

  it('两位成员各自查得到自己的锚点，不是同一个节点', () => {
    const rows: readonly GuiRow[] = [
      {
        id: 'member-a1',
        kind: 'member',
        seq: 1,
        frozen: false,
        name: '侦查手',
        expert: 'researcher',
        status: 'running',
      },
      {
        id: 'member-a2',
        kind: 'member',
        seq: 2,
        frozen: false,
        name: '撰稿手',
        expert: 'writer',
        status: 'running',
      },
    ];
    render(<TeamBoard rows={rows} board={emptyBoard()} />);

    const first = document.querySelector('[data-dock-target="member-a1"]');
    const second = document.querySelector('[data-dock-target="member-a2"]');
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
  });
});

describe('带活动摘要的插件卡带着自己的锚点', () => {
  it('转录里那张卡带 data-dock-target，与面板那一行同一条锚点', () => {
    const rows = rowsOfFrames([
      pluginFrameOf(1, pluginEventType(FIXTURE_OWNER, 'card'), {
        title: '合成条目',
        key: 'k1',
        activity: { kindLabel: '合成条目', status: 'running' },
      }),
    ]);
    render(
      <TranscriptPane
        transcript={{ rows, lastSeq: 1, seen: new Set<string>() }}
        session={undefined}
      />,
    );
    expect(
      document.querySelector(`[data-row="view"][data-dock-target="${fixtureAnchorOf('k1')}"]`),
    ).not.toBeNull();
  });

  it('不属于活跃三类的行（如 tool）不带这个属性——面板本来就不会导航到它', () => {
    render(
      <ProcessCard
        row={{
          id: 'c1',
          kind: 'tool',
          callId: 'c1',
          seq: 1,
          frozen: false,
          name: 'Read',
          preview: '读取文件',
        }}
      />,
    );
    expect(document.querySelector('[data-dock-target]')).toBeNull();
  });
});
