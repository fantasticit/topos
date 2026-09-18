/**
 * **侧栏的「N 分钟前」会自己往前走。**
 *
 * 任务行是 `memo` 过的，只在自己那条任务变了时重画。从前它的相对时间是「顺带」刷新的：
 * 别的会话每来一帧整棵树重渲，这一行跟着重算。memo 之后那条路断了，一条跑完的任务会
 * 一直写着「刚刚」（独立审查指出）。现在侧栏每分钟换一次「现在」交给每一行。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SidebarWorkspaceGroups } from '@/app/shell/SidebarWorkspaceGroups.js';

const START = new Date(2026, 8, 17, 10, 0, 0).getTime();

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout'] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('过了两分钟，行上的相对时间跟着变', () => {
  render(
    <SidebarWorkspaceGroups
      workspaces={[{ id: 'main', name: 'main' }]}
      sessions={[
        {
          sessionId: 's1',
          workspaceId: 'main',
          phase: 'idle',
          pendingRequests: [],
          createdAt: START,
        },
      ]}
      currentWorkspaceId="main"
      currentSessionId={null}
      onSelectSession={() => undefined}
    />,
  );
  const time = () => document.querySelector('[data-session-time]')?.textContent;
  expect(time()).toBe('刚刚');
  act(() => {
    vi.advanceTimersByTime(120_000);
  });
  expect(time()).toBe('2 分钟前');
});
