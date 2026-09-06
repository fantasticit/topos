import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { initialState } from '@/app/composition/app-state.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { type UiSession } from '@/features/conversation/model/session.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function session(phase: UiSession['phase'], createdAt?: number): UiSession {
  return {
    sessionId: phase,
    workspaceId: 'main',
    phase,
    pendingRequests: [],
    preview: `${phase} task`,
    ...(createdAt === undefined ? {} : { createdAt }),
  };
}

describe('侧栏任务元数据', () => {
  it('每条任务都呈现可读状态，有时间时同时呈现相对时间', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-28T12:00:00Z'));
    const sessions = [
      session('idle', Date.now() - 3 * 60_000),
      session('running', Date.now() - 60 * 60_000),
      session('needs-input'),
    ];

    render(
      <AppSidebar
        state={{ ...initialState(), sessions }}
        dispatch={() => undefined}
        workspaces={[]}
      />,
    );

    expect(document.querySelector('[data-session="idle"] [data-status]')).toBeNull();
    expect(
      document.querySelector('[data-session="running"] [data-status="running"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-session="needs-input"] [data-status="needs-input"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-session="idle"] [data-session-time]')).not.toBeNull();
    expect(document.querySelector('[data-session="needs-input"] [data-session-time]')).toBeNull();
  });

  it('可以按状态过滤任务，并随时恢复全部任务', async () => {
    const user = userEvent.setup();
    render(
      <AppSidebar
        state={{ ...initialState(), sessions: [session('idle'), session('error')] }}
        dispatch={() => undefined}
        workspaces={[]}
      />,
    );

    await user.click(document.querySelector('[data-session-filter-toggle]') as Element);
    await user.click(document.querySelector('[data-task-filter="error"]') as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-session="error"]')).not.toBeNull();
      expect(document.querySelector('[data-session="idle"]')).toBeNull();
    });

    await user.click(document.querySelector('[data-session-filter-toggle]') as Element);
    const allFilters = document.querySelectorAll('[data-task-filter="all"]');
    fireEvent.click(allFilters.item(allFilters.length - 1));
    await waitFor(() => {
      expect(document.querySelector('[data-session="idle"]')).not.toBeNull();
    });
  });
});
