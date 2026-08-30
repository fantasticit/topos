import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryCenter } from '@/ui/MemoryCenter.js';
import { memoryPort, record, snapshot } from '@/../test/ui/memory-fixture.js';
import type { MemorySnapshot } from '@/ui/memory-commands.js';
afterEach(cleanup);
it('工作区切换后旧读取晚到不能覆盖新记录', async () => {
  let finish!: (snapshot: MemorySnapshot) => void;
  const old = memoryPort({
    load: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const next = memoryPort({
    load: async () => ({ ...snapshot, user: [{ ...record, id: 'new' }] }),
  });
  const view = render(<MemoryCenter port={old} />);
  view.rerender(<MemoryCenter port={next} />);
  await waitFor(() => expect(document.querySelector('[data-memory-record="new"]')).not.toBeNull());
  await act(async () => finish(snapshot));
  expect(document.querySelector('[data-memory-record="new"]')).not.toBeNull();
  expect(document.querySelector('[data-memory-record="u"]')).toBeNull();
});
it.each(['formation', 'history', 'toggle', 'review'] as const)(
  '异步%s失败在页内可见，不产生未处理拒绝',
  async (kind) => {
    const fail = vi.fn(async () => {
      throw Error('denied');
    });
    const port = memoryPort({
      load: async () => ({
        ...snapshot,
        proposals: [{ id: 'p', operation: 'add', status: 'pending', reason: 'reason' }],
      }),
      setProposalFormation: fail,
      history: fail,
      update: fail,
      review: fail,
    });
    render(<MemoryCenter port={port} />);
    await waitFor(() => expect(document.querySelector('[data-memory-center]')).not.toBeNull());
    const selector = {
      formation: '[data-memory-proposal-formation]',
      history: '[data-memory-record="u"] [aria-label="查看修订历史"]',
      toggle: '[data-memory-always="u"]',
      review: '[data-memory-proposal="p"] button',
    }[kind];
    fireEvent.click(document.querySelector(selector)!);
    await waitFor(() =>
      expect(document.querySelector('[data-memory-operation-error]')).not.toBeNull(),
    );
    expect(fail).toHaveBeenCalledOnce();
  },
);
