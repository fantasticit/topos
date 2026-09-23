import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConversationMonitor } from '@/app/composition/ConversationMonitor.js';
import type { GuiRow, TeamBoardData } from '@/features/conversation/model/index.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

vi.mock('@/features/conversation/index.js', () => ({
  ActiveDock: () => <div data-active-dock-stub="true" />,
}));

const board = {} as TeamBoardData;

function artifact(id: string): LibraryRow {
  return {
    id,
    sessionId: 's1',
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

  it('仅按事实渲染产出与能力模块，并把产出操作交给调用方', () => {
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

    expect(
      [...container.querySelectorAll('[data-monitor-module]')].map((node) =>
        node.getAttribute('data-monitor-module'),
      ),
    ).toEqual(['artifacts', 'capabilities']);
    expect(container.querySelector('[data-monitor-capability="skill:impeccable"]')).not.toBeNull();
    expect(container.querySelector('[data-monitor-capability="mcp:workspace"]')).not.toBeNull();

    getByRole('button', { name: /report\.md/u }).click();
    expect(onOpenArtifact).toHaveBeenCalledWith('report');
  });
});
