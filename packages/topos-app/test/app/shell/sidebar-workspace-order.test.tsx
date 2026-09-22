import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { SidebarWorkspaceGroups } from '@/app/shell/SidebarWorkspaceGroups.js';

afterEach(cleanup);

it('侧栏保留宿主工作区顺序，任务仍留在所属分组', () => {
  const view = render(
    <SidebarWorkspaceGroups
      workspaces={[
        { id: 'z-new', name: '新工作区' },
        { id: 'b-middle', name: '中间工作区' },
        { id: 'a-old', name: '旧工作区' },
      ]}
      sessions={[
        {
          sessionId: 'task-new',
          workspaceId: 'z-new',
          phase: 'idle',
          pendingRequests: [],
          createdAt: 1_700_000_000_000,
        },
        {
          sessionId: 'task-old',
          workspaceId: 'a-old',
          phase: 'idle',
          pendingRequests: [],
          createdAt: 1_600_000_000_000,
        },
      ]}
      currentWorkspaceId="z-new"
      currentSessionId={null}
      onSelectSession={() => undefined}
    />,
  );

  const groups = [...view.container.querySelectorAll('[data-workspace-group]')];
  expect(groups.map((group) => group.getAttribute('data-workspace-group'))).toEqual([
    'z-new',
    'b-middle',
    'a-old',
  ]);
  expect(groups[0]?.querySelector('[data-session="task-new"]')).not.toBeNull();
  expect(groups[2]?.querySelector('[data-session="task-old"]')).not.toBeNull();
});
