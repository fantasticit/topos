import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useMemory } from '@/ui/use-memory.js';
import { record } from '@/../test/ui/memory-fixture.js';
it('面板端口所有操作经过插件命名空间，范围和修订不丢失', async () => {
  const call = vi.fn(async (method: string) => {
    if (method.endsWith('.list')) {
      return { records: [record], problems: [] };
    }
    if (method.endsWith('.proposals-list')) {
      return { proposals: [], problems: [] };
    }
    if (method.endsWith('.proposal-settings')) {
      return { memoryProposals: true };
    }
    if (method.endsWith('.history')) {
      return { revisions: [], problems: [] };
    }
    return record;
  });
  const { result, rerender } = renderHook(({ workspaceId }) => useMemory({ call }, workspaceId), {
    initialProps: { workspaceId: 'w' },
  });
  const port = result.current!;
  expect((await port.load()).proposalFormationEnabled).toBe(true);
  await port.create(record);
  await port.update(record);
  await port.remove(record);
  await port.history(record);
  await port.review('p', 'accept');
  await port.review('p', 'reject');
  await port.setProposalFormation(true);
  expect(call).toHaveBeenCalledWith(
    '@topos/plugin-memory.update',
    expect.objectContaining({ workspaceId: 'w', expectedRevision: 1, id: 'u' }),
  );
  expect(call).toHaveBeenCalledWith('@topos/plugin-memory.remove', {
    workspaceId: 'w',
    expectedRevision: 1,
    id: 'u',
    scope: 'user',
  });
  expect(call).toHaveBeenCalledWith(
    '@topos/plugin-memory.history',
    expect.objectContaining({ workspaceId: 'w', id: 'u' }),
  );
  expect(call).toHaveBeenCalledWith('@topos/plugin-memory.proposals-accept', {
    workspaceId: 'w',
    id: 'p',
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-memory.proposals-reject', {
    workspaceId: 'w',
    id: 'p',
  });
  expect(call).toHaveBeenCalledWith('@topos/plugin-memory.set-proposal-settings', {
    enabled: true,
  });
  rerender({ workspaceId: '' });
  await result.current!.create(record);
  expect(call).toHaveBeenLastCalledWith('@topos/plugin-memory.create', record);
});
it('没有控制面时不造不可用端口', () => {
  const { result } = renderHook(() => useMemory(undefined, ''));
  expect(result.current).toBeUndefined();
});
