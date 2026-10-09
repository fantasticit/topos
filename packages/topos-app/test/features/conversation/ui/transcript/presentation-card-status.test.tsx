/**
 * **卡级状态（S-APP-11，design §23.15）**：卡头状态字的色调档由卡级 `status` 决定，与活动摘要的
 * `activity.status` 互不替代——两者都在时听卡级的，卡级缺席才回落到活动摘要；闭集外的值当缺席。
 * 卡级状态不让一张卡进活动面板。
 *
 * 判据落在 `data-status` 档位与面板条目数上，不落在颜色上。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { activeDockViewOf } from '@/features/conversation/model/activity/active-dock.js';
import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { presentationOf, type Presentation } from '@/shared/lib/presentation.js';
import { pluginEventType } from '@topos/plugin-contract';

import {
  FIXTURE_OWNER,
  pluginFrameOf,
  rowsOfFrames,
} from '../../../../fixtures/plugin-activity.js';

afterEach(cleanup);

function viewOf(raw: Record<string, unknown>): Presentation {
  const view = presentationOf(raw);
  if (view === undefined) {
    throw new Error('这份描述本该读得出来');
  }
  return view;
}

function statusOf(raw: Record<string, unknown>): string | null {
  const { container } = render(<PresentationCard view={viewOf(raw)} />);
  return container.querySelector('[data-row="view"]')?.getAttribute('data-status') ?? null;
}

describe('卡头状态字的色调档', () => {
  it('卡级状态决定色调档；与活动摘要同在时听卡级的', () => {
    expect(statusOf({ title: '历史卡', status: 'failed', state: '终态' })).toBe('failed');
    expect(
      statusOf({
        title: '两者都在',
        status: 'done',
        activity: { kindLabel: '合成', status: 'running' },
      }),
    ).toBe('done');
  });

  it('卡级缺席回落到活动摘要；闭集外的卡级值当缺席', () => {
    expect(
      statusOf({ title: '只有活动', activity: { kindLabel: '合成', status: 'blocked' } }),
    ).toBe('blocked');
    expect(
      statusOf({
        title: '卡级非法',
        status: 'verifying',
        activity: { kindLabel: '合成', status: 'stopped' },
      }),
    ).toBe('stopped');
    expect(statusOf({ title: '都没有' })).toBeNull();
  });

  it('只带卡级状态的卡不进活动面板、不计总进度', () => {
    const rows = rowsOfFrames([
      pluginFrameOf(1, pluginEventType(FIXTURE_OWNER, 'report'), {
        title: '历史卡',
        key: 'h1',
        status: 'done',
      }),
    ]);
    const view = activeDockViewOf(rows, []);
    expect(view.items).toHaveLength(0);
    expect(view.progress).toEqual({ done: 0, total: 0 });
  });
});
