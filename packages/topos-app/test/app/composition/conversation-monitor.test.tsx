import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConversationMonitor } from '@/app/composition/ConversationMonitor.js';
import type { GuiRow, TeamBoardData } from '@/features/conversation/model/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

vi.mock('@/features/conversation/index.js', () => ({
  ActiveDock: () => <div data-active-dock-stub="true" />,
}));

const board = {} as TeamBoardData;
const teamSummon: SummonPort = {
  experts: [],
  teams: [
    {
      kind: 'team',
      id: 'research',
      lead: 'lead',
      members: ['lead', 'macro', 'market'],
      skills: [],
      source: 'team-md',
      displayName: '研究团队',
    },
  ],
  summoned: { kind: 'team', id: 'research' },
};

function artifact(id: string, sessionId = 's1'): LibraryRow {
  return {
    id,
    sessionId,
    name: `${id}.md`,
    kind: 'document',
    status: 'available',
    bytes: 1_024,
    createdAt: 1,
    mediaType: 'text/markdown',
  };
}

function row(overrides: Partial<GuiRow> & Pick<GuiRow, 'id' | 'kind'>): GuiRow {
  return { frozen: false, seq: 1, ...overrides };
}

afterEach(cleanup);

describe('ConversationMonitor', () => {
  it('没有会话事实时只渲染总空态', () => {
    const { container } = render(
      <ConversationMonitor rows={[]} tree={[]} library={[]} sessionId="s1" board={board} />,
    );

    expect(container.querySelectorAll('[data-monitor-module]')).toHaveLength(0);
    expect(container.querySelector('[data-monitor-empty]')).not.toBeNull();
  });

  it('仅按事实注册模块标签，切换后只渲染所选模块并把产出操作交给调用方', () => {
    const onOpenArtifact = vi.fn();
    const { container, getByRole } = render(
      <ConversationMonitor
        rows={[
          row({ id: 'user-1', kind: 'text', text: '@skill{impeccable}' }),
          row({ id: 'tool-1', kind: 'tool', name: 'mcp__workspace__read_file' }),
        ]}
        tree={[]}
        library={[artifact('report')]}
        sessionId="s1"
        board={board}
        onOpenArtifact={onOpenArtifact}
      />,
    );

    expect(screen.getByRole('tab', { name: '产出 1' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: '技能与 MCP 2' }).getAttribute('aria-selected')).toBe(
      'false',
    );
    expect(container.querySelector('[data-monitor-module="artifacts"]')).not.toBeNull();
    expect(container.querySelector('[data-monitor-module="capabilities"]')).toBeNull();

    getByRole('button', { name: /report\.md/u }).click();
    expect(onOpenArtifact).toHaveBeenCalledWith('report');

    fireEvent.click(screen.getByRole('tab', { name: '技能与 MCP 2' }));
    expect(container.querySelector('[data-monitor-module="artifacts"]')).toBeNull();
    expect(container.querySelector('[data-monitor-capability="skill:impeccable"]')).not.toBeNull();
    expect(container.querySelector('[data-monitor-capability="mcp:workspace"]')).not.toBeNull();
  });

  it('普通会话优先任务，团队会话优先团队，所选模块消失后回退', () => {
    const activity = row({
      id: 'agent-1',
      kind: 'subagent',
      expert: 'researcher',
      status: 'running',
    });
    const view = render(
      <ConversationMonitor
        rows={[activity]}
        tree={[]}
        library={[artifact('report')]}
        sessionId="s1"
        board={board}
      />,
    );

    expect(screen.getByRole('tab', { name: '任务 1' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: '产出 1' }));
    expect(view.container.querySelector('[data-monitor-module="artifacts"]')).not.toBeNull();

    view.rerender(
      <ConversationMonitor rows={[activity]} tree={[]} library={[]} sessionId="s1" board={board} />,
    );
    expect(view.container.querySelector('[data-monitor-module="tasks"]')).not.toBeNull();
    expect(view.container.querySelector('[role="tablist"]')).toBeNull();

    view.rerender(
      <ConversationMonitor
        rows={[]}
        tree={[]}
        library={[artifact('report', 's2')]}
        sessionId="s2"
        summon={teamSummon}
        board={board}
      />,
    );
    expect(screen.getByRole('tab', { name: '团队 3' }).getAttribute('aria-selected')).toBe('true');
    expect(view.container.querySelector('[data-monitor-module="team"]')).not.toBeNull();
  });
});
