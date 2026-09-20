// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { CollaborationPane } from '@/surface/CollaborationPane.js';
import type { CollaborationService } from '@/surface/model.js';
import { paneTab } from '../support/pane-tabs';

afterEach(cleanup);

function service(over: Partial<CollaborationService> = {}): CollaborationService {
  return {
    listAgents: vi.fn(async () => []),
    saveAgent: vi.fn(async () => undefined),
    removeAgent: vi.fn(async () => undefined),
    probeRemote: vi.fn(async () => ({ name: '', endpoint: '' })),
    saveTeam: vi.fn(async () => undefined),
    readTeam: vi.fn(async () => {
      throw new Error('不该被调到');
    }),
    removeTeam: vi.fn(async () => undefined),
    uploadAgentAvatar: vi.fn(async () => 'avatars/x.png'),
    uploadTeamAvatar: vi.fn(async () => 'avatar.png'),
    ...over,
  } as CollaborationService;
}

/**
 * **Wire 未完成不算完成。**
 *
 * `AvatarField` 做了明确降级：没拿到上传口就整段头像入口不出现。那条降级是对的
 * ——不摆点了没反应的按钮——但它也意味着**接线漏了的现象与"故意不接"一模一样**：
 * 两边的用例都绿着，而屏幕上小队那张表根本没有头像。
 *
 * 本仓真出过同形的事（`orphanJobsOf` 有实现、有用例、有导出，全仓零调用者），
 * 所以这一条从最外面那一层进去，判的是**组建小队那张表上头像入口在不在**。
 */
it('组建小队那张表接得到头像上传口', async () => {
  const user = userEvent.setup();
  render(
    <CollaborationPane
      service={service()}
      workspaceId="w1"
      experts={[]}
      teams={[]}
      workspaces={[{ id: 'w1', name: 'w1' }]}
    />,
  );

  /* 小队目录 → 组建：走用户真走的那条路，而不是伸手去拨内部状态。 */
  await user.click(paneTab('teams'));
  await user.click(await screen.findByRole('button', { name: /组建 Agent 小队/u }));

  const builder = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-collaboration-view="team-builder"]');
    expect(found, '组建小队那张表没打开').not.toBeNull();
    return found as HTMLElement;
  });

  expect(builder.querySelector('[data-avatar-state]')).toBeInstanceOf(HTMLElement);
  expect(screen.getAllByRole('button', { name: /上传头像/u }).length).toBeGreaterThan(0);
});
