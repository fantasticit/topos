// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MemberBoardView } from '@/surface-cards/MemberBoardView.js';
import type { TeamMemberRow } from '@/surface-cards/model.js';

afterEach(cleanup);

const member = {
  id: 'card-1',
  member: '阿岚',
  expert: 'researcher',
  status: 'running',
  task: '核对',
  workItemId: 'work-1',
  team: 'quality',
} as TeamMemberRow;

describe('虚拟化重挂后的收起选择', () => {
  it('读回之前不画展开内容，重挂恢复收起并允许再次展开', async () => {
    let resolveRead: ((value: unknown) => void) | undefined;
    const saved: Record<string, boolean> = { 'card-1': true };
    const client = {
      call: async () => ({ sessionId: 'session-1', pulse: 1 }),
      callControl: async (method: string, params: Record<string, unknown>) => {
        if (method === 'team.cards.collapse.read') {
          return new Promise((resolve) => {
            resolveRead = resolve;
          });
        }
        if (method === 'team.cards.collapse.write') {
          saved[String(params.cardId)] = params.collapsed === true;
        }
        return { entries: [], cursor: {}, owned: [] };
      },
    } as never;
    const first = render(<MemberBoardView client={client} members={[member]} />);
    await waitFor(() => expect(resolveRead).toBeDefined());
    expect(first.container.querySelector('[data-member-name]')).toBeNull();
    resolveRead?.(saved);
    await waitFor(() =>
      expect(first.container.querySelector('[data-member-collapsed="true"]')).not.toBeNull(),
    );
    first.unmount();

    const second = render(<MemberBoardView client={client} members={[member]} />);
    await waitFor(() => expect(resolveRead).toBeDefined());
    resolveRead?.(saved);
    await waitFor(() =>
      expect(second.container.querySelector('[data-member-collapsed="true"]')).not.toBeNull(),
    );
    fireEvent.click(second.container.querySelector('[data-member-toggle]') as HTMLElement);
    expect(second.container.querySelector('[data-member-collapsed="false"]')).not.toBeNull();
    await waitFor(() => expect(saved['card-1']).toBe(false));
  });
});
