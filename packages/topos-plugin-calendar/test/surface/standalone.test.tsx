import { act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { mountCalendarRemindersSurface } from '@/surface/standalone.js';

it('真实提醒入口经宿主通知能力投递，关闭时不写回执', async () => {
  const call = vi.fn(async (method: string) =>
    method === 'notification.deliver' ? { status: 'disabled' } : {},
  );
  const callControl = vi.fn(async () => ({
    items: [
      {
        id: 'one',
        revision: 1,
        title: '事项',
        date: '2026-11-05',
        priority: 'normal',
        status: 'open',
        notes: '',
        workspaceId: null,
        dueAt: null,
        remindAt: 100,
        notifiedAt: null,
        acknowledgedAt: null,
        completedAt: null,
        createdAt: 0,
        updatedAt: 0,
      },
    ],
  }));
  const element = document.createElement('div');
  document.body.append(element);
  let dispose = () => {};
  try {
    await act(async () => {
      dispose = await mountCalendarRemindersSurface(element, {
        call,
        callControl,
      } as unknown as PluginSurfaceClient);
    });
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith('notification.deliver', {
        title: expect.any(String),
        body: '事项',
      }),
    );
    expect(callControl).toHaveBeenCalledTimes(1);
    expect(element.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => dispose());
    element.remove();
  }
});
