import { afterEach, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { SidebarSessionRow } from '@/features/conversation/ui/SidebarSessionRow.js';
afterEach(cleanup);
it('普通会话没有来源槽，声明图标不依赖固定排序标记', () => {
  const session = {
    sessionId: 'test-session',
    workspaceId: 'test-workspace',
    phase: 'idle',
    pendingRequests: [],
    preview: '测试会话',
  } as const;
  const view = render(<SidebarSessionRow session={session} current={false} onSelect={() => {}} />);
  expect(view.container.querySelector('[data-session-source]')).toBeNull();
  view.rerender(
    <SidebarSessionRow
      session={{ ...session, presentation: { icon: 'data:image/png;base64,AA==' } }}
      current={true}
      onSelect={() => {}}
    />,
  );
  expect(view.container.querySelector('[data-session-source] img')).not.toBeNull();
  expect(view.container.querySelector('[data-session-status-slot]')).not.toBeNull();
});

it('执行者与通道来源共存时使用执行者声明，不改变通道固定语义', () => {
  const icon = 'data:image/png;base64,AA==';
  const executorIcon = 'data:image/png;base64,AQ==';
  const session = {
    sessionId: 's1',
    workspaceId: 'w1',
    phase: 'idle',
    pendingRequests: [],
    presentation: { icon, executorIcon, pinned: true },
  } as const;
  const view = render(<SidebarSessionRow session={session} current={false} onSelect={() => {}} />);
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe(executorIcon);
});
