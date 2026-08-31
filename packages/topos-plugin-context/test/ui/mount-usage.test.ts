import { act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { mountUsage } from '@/ui/mount-usage.js';
it('作用域变为无会话时清除旧入口，不允许继续读取前一会话', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const handle = mountUsage(
    container,
    { workspaceId: 'w', sessionId: 's' },
    { owner: 'fixture', services: { control: { call: vi.fn(async () => ({})) } } },
  );
  if (typeof handle !== 'object' || handle === null) {
    throw Error('missing handle');
  }
  try {
    await waitFor(() =>
      expect(container.querySelector('[data-context-usage-trigger]')).not.toBeNull(),
    );
    await act(async () => handle.update({ workspaceId: 'w' }));
    expect(container.childNodes.length).toBe(0);
    await act(async () => handle.update(null));
    expect(container.childNodes.length).toBe(0);
  } finally {
    await act(async () => handle.dispose());
    container.remove();
  }
});
it('没有控制面时不显示不可操作入口且可清理', async () => {
  const container = document.createElement('div');
  const handle = mountUsage(container, {}, { owner: 'fixture', services: {} });
  expect(container.childNodes.length).toBe(0);
  await act(async () => {
    if (typeof handle === 'object') {
      handle.dispose();
    }
  });
});
