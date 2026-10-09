/**
 * **端到端锚点用例**：走真实的 `TranscriptPane` 渲染，而不是手工往 `document.body` 里塞一个
 * 假的 `data-dock-target` 节点——假节点从来不会被折叠卸载，「折叠区卸载锚点」这类缺陷因此
 * 无从现形（review finding 1）。
 *
 * 一个中性合成 owner 发两样东西：一张键控清单卡（条目带 `key`）与两条活动行（`key` 与条目
 * 同名）。平台按 (owner, key) 给两边生成同一条锚点，插件不写 DOM 锚点。覆盖的降级链：
 *
 *  1. 卡片展开时，面板一行直接滚到条目自己的 `data-dock-target`；
 *  2. 卡片折叠时条目锚点跟着卸载，降级到卡片外层的 `data-dock-card-targets`（JSON 数组）
 *     并展开它；
 *  3. 两者都没有时，面板上出现看得见的反馈，不静默失败。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

import {
  activityFrameOf,
  cardFrameOf,
  fixtureAnchorOf,
  rowsOfFrames,
} from '../../../fixtures/plugin-activity.js';

afterEach(cleanup);

beforeEach(() => {
  // 面板要以展开面板呈现，不是徽章。
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: 1600,
  });
});

const rows = rowsOfFrames([
  cardFrameOf(1, {
    key: 'run:r1',
    items: [
      { key: 'item:a', label: '注册插件', mark: 'running' },
      { key: 'item:b', label: '接入审批', mark: 'blocked' },
    ],
  }),
  activityFrameOf(2, { key: 'item:a', status: 'running' }),
  activityFrameOf(3, { key: 'item:b', status: 'blocked' }),
]);

const anchors = [fixtureAnchorOf('item:a'), fixtureAnchorOf('item:b')];

/**
 * 转录只喂卡片那一行：只喂活动面板的描述符（`placement: 'activity'`）按设计不上屏。
 * （现状 `AppTranscript` 仍把它们画成卡，见交付报告；这里按设计喂，不让那张多出来的卡
 * 冒充条目锚点。）
 */
const transcriptRows = rows.filter((row) => row.view?.placement !== 'activity');

function renderBoth(): void {
  render(
    <TranscriptPane
      transcript={{ rows: transcriptRows, lastSeq: 3, seen: new Set() }}
      session={undefined}
    />,
  );
  render(<ActiveDock rows={rows} />);
}

function cardNode(): HTMLElement {
  return document.querySelector('[data-dock-card-targets]') as HTMLElement;
}

function dockRow(anchor: string): HTMLElement {
  return document.querySelector(`[data-dock-row="${anchor}"]`) as HTMLElement;
}

function collapseCard(): void {
  fireEvent.click(cardNode().querySelector('[data-process-toggle]') as HTMLElement);
  expect(cardNode().getAttribute('data-process-open')).toBe('false');
}

describe('活动面板：锚点降级链（端到端，真实转录 DOM）', () => {
  it('面板列出的每一条，在真实转录里折叠之前都能查到条目锚点', () => {
    renderBoth();
    expect(
      [...document.querySelectorAll('[data-active-dock-list] [data-dock-row]')].map((node) =>
        node.getAttribute('data-dock-row'),
      ),
    ).toEqual(anchors);
    for (const anchor of anchors) {
      expect(document.querySelector(`[data-dock-target="${anchor}"]`)).not.toBeNull();
    }
  });

  it('卡片外层的锚点清单是一份 JSON 数组，列着它装的每一条', () => {
    renderBoth();
    expect(JSON.parse(cardNode().getAttribute('data-dock-card-targets') ?? '[]')).toEqual(anchors);
  });

  it('清单卡折叠之后，点面板一行仍然滚得到——降级到卡片锚点并展开它', () => {
    renderBoth();
    collapseCard();
    // 折叠之后，条目锚点确实跟着卸载了——这正是这条用例要复现的缺陷现场。
    expect(document.querySelector(`[data-dock-target="${fixtureAnchorOf('item:a')}"]`)).toBeNull();

    const scrollIntoView = vi.fn();
    cardNode().scrollIntoView = scrollIntoView;
    fireEvent.click(dockRow(fixtureAnchorOf('item:a')));

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(cardNode().getAttribute('data-process-open')).toBe('true');
    expect(
      document.querySelector(`[data-dock-target="${fixtureAnchorOf('item:a')}"]`),
    ).not.toBeNull();
    expect(document.querySelector('[data-dock-row-missing]')).toBeNull();
  });

  it('折叠区里的第二条同样能查到卡片、展开它', () => {
    renderBoth();
    collapseCard();
    cardNode().scrollIntoView = vi.fn();

    fireEvent.click(dockRow(fixtureAnchorOf('item:b')));
    expect(
      document.querySelector(`[data-dock-target="${fixtureAnchorOf('item:b')}"]`),
    ).not.toBeNull();
  });

  it('目标既没有条目锚点、也没有所属卡片时，给出看得见的反馈，不静默失败', () => {
    render(<ActiveDock rows={rows} />);
    fireEvent.click(dockRow(fixtureAnchorOf('item:a')));
    expect(
      document.querySelector(
        `[data-dock-row="${fixtureAnchorOf('item:a')}"] ~ [data-dock-row-missing]`,
      ),
    ).not.toBeNull();
  });
});
