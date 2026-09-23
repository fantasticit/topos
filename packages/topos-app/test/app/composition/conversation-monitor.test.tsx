import { readFileSync } from 'node:fs';
import path from 'node:path';

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConversationMonitor } from '@/app/composition/ConversationMonitor.js';
import type { GuiRow, TeamBoardData } from '@/features/conversation/model/index.js';
import type { SummonPort } from '@/features/skill-catalog/application/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

vi.mock('@/features/conversation/index.js', () => ({
  ActiveDock: () => <div data-active-dock-stub="true" />,
}));

const board = {} as TeamBoardData;
const monitorCss = readFileSync(
  path.resolve(process.cwd(), 'src/app/composition/conversation-monitor.module.css'),
  'utf8',
);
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
  it('嵌入的当前活动与团队活动共用无外框工作面', () => {
    const surface = monitorCss.match(
      /\.section :global\(\[data-active-dock\]\),\s*\.section :global\(\[data-team-activity\]\)\s*\{(?<body>[^}]*)\}/u,
    )?.groups?.body;

    expect(surface).toBeDefined();
    expect(surface).toMatch(/\bpadding:\s*0;/u);
    expect(surface).toMatch(/\bborder:\s*0;/u);
    expect(surface).toMatch(/\bborder-radius:\s*0;/u);
    expect(surface).toMatch(/\bbackground:\s*transparent;/u);
    expect(surface).toMatch(/\bbox-shadow:\s*none;/u);
  });

  it('没有会话事实时只渲染总空态', () => {
    const { container } = render(
      <ConversationMonitor rows={[]} tree={[]} library={[]} sessionId="s1" board={board} />,
    );

    expect(container.querySelectorAll('[data-monitor-module]')).toHaveLength(0);
    expect(container.querySelector('[data-monitor-empty]')).not.toBeNull();
  });

  it('仅按事实同时平铺模块并把产出操作交给调用方', () => {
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

    expect(container.querySelector('[role="tablist"]')).toBeNull();
    expect(container.querySelector('[data-monitor-module="artifacts"]')).not.toBeNull();
    expect(container.querySelector('[data-monitor-module="capabilities"]')).not.toBeNull();
    expect(container.querySelector('[data-monitor-capability="skill:impeccable"]')).not.toBeNull();
    expect(container.querySelector('[data-monitor-capability="mcp:workspace"]')).not.toBeNull();

    getByRole('button', { name: /report\.md/u }).click();
    expect(onOpenArtifact).toHaveBeenCalledWith('report');
  });

  it('按稳定顺序平铺任务、产出、技能与 MCP、团队', () => {
    const activity = row({
      id: 'agent-1',
      kind: 'subagent',
      expert: 'researcher',
      status: 'running',
    });
    const { container } = render(
      <ConversationMonitor
        rows={[
          activity,
          row({ id: 'user-1', kind: 'text', text: '@skill{impeccable}' }),
          row({ id: 'tool-1', kind: 'tool', name: 'mcp__workspace__read_file' }),
        ]}
        tree={[]}
        library={[artifact('report')]}
        sessionId="s1"
        summon={teamSummon}
        board={board}
      />,
    );

    expect(
      [...container.querySelectorAll('[data-monitor-module]')].map((node) =>
        node.getAttribute('data-monitor-module'),
      ),
    ).toEqual(['tasks', 'artifacts', 'capabilities', 'team']);
    expect(container.querySelector('[role="tablist"]')).toBeNull();
  });
});
