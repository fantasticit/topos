/**
 * **身份对拍**：同一条 row，转录卡片与活跃条目浮坞必须给出同一份图标 + 色调
 * （design.md D5：「面板与卡片说的是同一件事」）。
 *
 * 此前面板按 `kind` 取一档固定身份（`toolIdentityOf(KIND_TOOL_NAME[kind])`），
 * 转录卡片走的是 `processIdentityOf`（子代理按专家算、成员按成员名散列）——两条
 * 路子。后果是同一位「调研员」子代理，卡片上是按专家算出的颜色，面板上是按
 * `kind` 固定的另一种颜色；两位不同的团队成员在卡片上各有各的颜色，在面板上却
 * 挤成同一种。这条用例直接对拍两处渲染出的 `data-tone` 与 `data-agent-icon`
 * （见 `AgentIcon.tsx`：这是一枚符号键，不是表现层细节，专为这类一致性核对而设）。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { emptyBoard } from '@/features/conversation/model/activity/team-board-data.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ActiveDock } from '@/features/conversation/ui/activity/ActiveDock.js';
import { TeamBoard } from '@/features/conversation/ui/activity/TeamBoard.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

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
  it('子代理：内置专家「调研员」', () => {
    const row: GuiRow = {
      id: 'subagent-1',
      kind: 'subagent',
      seq: 1,
      frozen: false,
      name: 'researcher',
      status: 'running',
    };
    const { container: cardRoot, unmount } = render(<ProcessCard row={row} />);
    const cardIdentity = identityOf(cardRoot, '[data-row="subagent"]');
    unmount();

    const { container: dockRoot } = render(<ActiveDock rows={[row]} />);
    const dockIdentity = identityOf(dockRoot, '[data-dock-row="subagent-1"]');

    expect(cardIdentity.tone).not.toBeNull();
    expect(dockIdentity).toEqual(cardIdentity);
  });

  it('子代理：用户自己写的专家，认不出时原样取名散列色', () => {
    const row: GuiRow = {
      id: 'subagent-2',
      kind: 'subagent',
      seq: 1,
      frozen: false,
      name: 'sre-oncall',
      status: 'running',
    };
    const { container: cardRoot, unmount } = render(<ProcessCard row={row} />);
    const cardIdentity = identityOf(cardRoot, '[data-row="subagent"]');
    unmount();

    const { container: dockRoot } = render(<ActiveDock rows={[row]} />);
    const dockIdentity = identityOf(dockRoot, '[data-dock-row="subagent-2"]');

    expect(dockIdentity).toEqual(cardIdentity);
  });

  it('团队成员：两位不同成员在卡片上各有各的颜色，面板上也要各有各的', () => {
    const memberA: GuiRow = {
      id: 'member-a',
      kind: 'member',
      seq: 1,
      frozen: false,
      name: '侦查手',
      expert: 'researcher',
      status: 'running',
    };
    const memberB: GuiRow = {
      id: 'member-b',
      kind: 'member',
      seq: 2,
      frozen: false,
      name: '拆解手',
      expert: 'planner',
      status: 'running',
    };

    const { container: boardRoot, unmount } = render(
      <TeamBoard rows={[memberA, memberB]} board={emptyBoard()} />,
    );
    const cardA = identityOf(boardRoot, '[data-member-name="侦查手"]');
    const cardB = identityOf(boardRoot, '[data-member-name="拆解手"]');
    unmount();

    const { container: dockRoot } = render(<ActiveDock rows={[memberA, memberB]} />);
    const dockA = identityOf(dockRoot, '[data-dock-row="member-a"]');
    const dockB = identityOf(dockRoot, '[data-dock-row="member-b"]');

    expect(dockA).toEqual(cardA);
    expect(dockB).toEqual(cardB);
    // 两位成员的身份不能撞车——否则"各有各的颜色"这句话本身就没有区分力。
    expect(cardA).not.toEqual(cardB);
  });

  it('流程：与卡片同一份固定身份', () => {
    const row: GuiRow = {
      id: 'workflow-1',
      kind: 'workflow',
      seq: 1,
      frozen: false,
      name: '发布流程',
      status: 'running',
    };
    const { container: cardRoot, unmount } = render(<ProcessCard row={row} />);
    const cardIdentity = identityOf(cardRoot, '[data-row="workflow"]');
    unmount();

    const { container: dockRoot } = render(<ActiveDock rows={[row]} />);
    const dockIdentity = identityOf(dockRoot, '[data-dock-row="workflow-1"]');

    expect(dockIdentity).toEqual(cardIdentity);
  });
});
