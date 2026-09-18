/**
 * **别的会话来帧，侧栏任务行一行都不重画**——在真实装配的整个 `App` 上。
 *
 * 组件级用例（`sidebar-row-rerender.test.tsx`）钉的是行本身；这一条钉的是**装配**：
 * 行的 `memo` 靠上游交来身份稳定的 `session` 与处理器，中间任何一层（`titledSessions`、
 * `AppSidebar`、`SidebarWorkspaceGroups`）现造一次，它就白做。实测这条链断着的时候，
 * 展开「查看更多」后 1000 条任务每帧 136ms，接好之后 7ms。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { createFakeHost } from '../fake-host.js';

const rowRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/features/conversation/model/session-time.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/conversation/model/session-time.js')>();
  return {
    ...actual,
    relativeSessionTime: (at: number) => {
      rowRenders.count += 1;
      return actual.relativeSessionTime(at);
    },
  };
});

const { App } = await import('@/app/App.js');

afterEach(cleanup);

const SESSIONS = Array.from({ length: 30 }, (_, index) => ({
  sessionId: `s${String(index)}`,
  workspaceId: 'main',
  phase: 'idle',
  createdAt: 1_700_000_000_000 + index,
}));

function hostWithSessions() {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return SESSIONS;
    }
    return original(method, params);
  };
  return host;
}

it('展开全部任务后，别的会话每来一帧，任务行都不重画', async () => {
  const host = hostWithSessions();
  render(<App bridge={host} />);
  const more = await waitFor(() => {
    const button = document.querySelector<HTMLElement>('[data-session-more="true"]');
    expect(button).not.toBeNull();
    return button!;
  });
  fireEvent.click(more);
  await waitFor(() => expect(document.querySelectorAll('[data-session]').length).toBe(30));
  /*
   * 先点开另一条。**没有当前任务时，第一帧会让应用跟到那条会话上**（`shouldFollowSession`），
   * 那一行因此重画一次——那是该有的变化，不是这里要钉的东西。
   */
  fireEvent.click(document.querySelector<HTMLElement>('[data-session="s0"]')!);
  await waitFor(() =>
    expect(document.querySelector('[data-session="s0"]')?.getAttribute('data-current')).toBe(
      'true',
    ),
  );
  rowRenders.count = 0;
  for (let seq = 1; seq <= 5; seq += 1) {
    act(() => {
      host.emit({
        type: 'frame',
        sessionId: 's5',
        frame: {
          v: 1,
          runId: 'r1',
          seq,
          ts: 0,
          kind: 'event',
          event: { type: 'message.delta', channel: 'answer', text: 'x', messageId: 'm1' },
        },
      } as never);
    });
  }
  expect(rowRenders.count).toBe(0);
});
