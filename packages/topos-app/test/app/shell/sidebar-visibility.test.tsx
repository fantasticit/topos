import { render, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SidebarWorkspaceGroups } from '@/app/shell/SidebarWorkspaceGroups.js';
import type { UiSession } from '@/features/conversation/model/session.js';
afterEach(cleanup);
it('实时会话仍保留可打开状态，但隐藏归属不进入工作区任务行', () => {
  const sessions: UiSession[] = [
    { sessionId: 'visible', workspaceId: 'w', phase: 'idle', pendingRequests: [] },
    {
      sessionId: 'private',
      workspaceId: 'w',
      phase: 'idle',
      pendingRequests: [],
      presentation: { hidden: true },
    },
  ];
  const view = render(
    <SidebarWorkspaceGroups
      sessions={sessions}
      workspaces={[{ id: 'w', name: '本机项目' }]}
      currentWorkspaceId="w"
      currentSessionId="private"
      onSelectSession={vi.fn()}
    />,
  );
  expect(view.container.querySelectorAll('[data-session]')).toHaveLength(1);
  expect(view.container.querySelector('[data-session="visible"]')).not.toBeNull();
  expect(view.container.querySelector('[data-session="private"]')).toBeNull();
});
