/**
 * **身份对拍**：同一条 row，转录卡片与活跃条目浮坞必须给出同一份图标 + 色调
 * （design.md D5：「面板与卡片说的是同一件事」）。
 *
 * 此前面板按 `kind` 取一档固定身份（`toolIdentityOf(KIND_TOOL_NAME[kind])`），
 * 转录卡片走的是另一套（带身份章种子的插件卡按种子算）——两条路子。后果是同一颗种子的插件卡，卡片上是按种子算出的颜色，面板上是按
 * `kind` 固定的另一种颜色；两位用着同一份本事的执行者在卡片上各有各的颜色，在
 * 面板上却挤成同一种（带图标种子那一档，design §23.21）。这条用例直接对拍两处渲染出的 `data-tone` 与 `data-agent-icon`
 * （见 `AgentIcon.tsx`：这是一枚符号键，不是表现层细节，专为这类一致性核对而设）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { pluginEventType } from '@topos/plugin-contract';

import {
  FIXTURE_OWNER,
  fixtureAnchorOf,
  pluginFrameOf,
  rowsOfFrames,
} from '../../../fixtures/plugin-activity.js';

afterEach(cleanup);

beforeEach(() => {
  // 宽窗口：面板要以展开的行列表呈现，不是徽章——折叠断点有它自己的用例。
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: 1600,
  });
});

function identityOf(
  root: ParentNode,
  cardSelector: string,
): { tone: string | null; icon: string | null } {
  const card = root.querySelector(cardSelector);
  return {
    tone: card?.getAttribute('data-tone') ?? null,
    icon: card?.querySelector('[data-agent-icon]')?.getAttribute('data-agent-icon') ?? null,
  };
}

describe('身份对拍：卡片与面板对同一行给出同一份图标 + 色调', () => {
  /** 一张带身份章种子、还在跑的中性插件卡：转录里画卡，面板里出一行。 */
  function seededRows(seed: string, iconSeed?: string, key = 'k1'): readonly GuiRow[] {
    return rowsOfFrames([
      pluginFrameOf(1, pluginEventType(FIXTURE_OWNER, 'card'), {
        title: '合成条目',
        key,
        avatar: iconSeed === undefined ? { seed } : { seed, iconSeed },
        activity: { kindLabel: '合成条目', status: 'running' },
      }),
    ]);
  }

  function parityOf(seed: string, iconSeed?: string, key = 'k1') {
    const rows = seededRows(seed, iconSeed, key);
    const { container: cardRoot, unmount } = render(
      <TranscriptPane
        transcript={{ rows, lastSeq: 1, seen: new Set<string>() }}
        session={undefined}
      />,
    );
    const card = identityOf(cardRoot, '[data-row="view"]');
    unmount();

    const { container: dockRoot } = render(<ActiveDock rows={rows} />);
    const dock = identityOf(dockRoot, `[data-dock-row="${fixtureAnchorOf(key)}"]`);
    cleanup();
    return { card, dock };
  }

  it('带种子的插件卡：种子落在内置专家上', () => {
    const { card, dock } = parityOf('researcher');

    expect(card.tone).not.toBeNull();
    expect(card.icon).not.toBeNull();
    expect(dock).toEqual(card);
  });

  it('带种子的插件卡：认不出的种子原样取名散列色', () => {
    const { card, dock } = parityOf('sre-oncall');

    expect(card.tone).not.toBeNull();
    expect(dock).toEqual(card);
  });

  it('带图标种子：两位用同一份本事的执行者在卡片上各有各的颜色，面板上也要各有各的', () => {
    const first = parityOf('侦查手', 'researcher', 'a');
    const second = parityOf('拆解手', 'researcher', 'b');

    expect(first.dock).toEqual(first.card);
    expect(second.dock).toEqual(second.card);
    // 同本事同图标、不同名不同色——否则"各有各的颜色"这句话本身就没有区分力。
    expect(first.card.icon).toBe(second.card.icon);
    expect(first.card.tone).not.toBe(second.card.tone);
  });
});
