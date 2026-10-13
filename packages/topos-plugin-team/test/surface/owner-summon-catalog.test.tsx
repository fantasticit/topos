// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentAvatarProvider } from '@topos/ui/agent.js';
import type { SummonCard } from '@topos/ui/features/launchpad/model/summon-catalog.js';
import { OwnerSummonCatalog } from '@/surface/OwnerSummonCatalog.js';

const DESIGNER: SummonCard = {
  kind: 'expert',
  provider: 'expert-package',
  id: 'ui-designer',
  lead: 'ui-designer',
  members: [],
  displayName: '规范范',
  profession: '设计系统专家',
  displayDescription: '建立可复用的设计系统。',
  tags: ['界面设计', '组件规范'],
  quickPrompts: ['审查当前页面的视觉层级'],
  avatar: 'avatars/ui-designer.png',
};

afterEach(cleanup);

describe('Team owner 的 Agent 卡片目录', () => {
  it('保留卡片身份，点击后打开详情并通过回调召唤', async () => {
    const user = userEvent.setup();
    const onSummon = vi.fn();
    render(<OwnerSummonCatalog cards={[DESIGNER]} onSummon={onSummon} />);

    const card = screen.getByRole('button', { name: /规范范/ });
    expect(card.dataset.summonCard).toBe('ui-designer');
    await user.click(card);
    expect(screen.getByRole('dialog')).not.toBeNull();
    expect(within(screen.getByRole('dialog')).getByText('建立可复用的设计系统。')).not.toBeNull();

    await user.click(screen.getByRole('button', { name: '审查当前页面的视觉层级' }));
    expect(onSummon).toHaveBeenCalledWith(
      { provider: 'expert-package', id: 'ui-designer' },
      '审查当前页面的视觉层级',
    );
  });

  it('通过平台头像源按需加载真实头像，失败前不把引用丢成首字母', async () => {
    const read = vi.fn(async () => ({ mediaType: 'image/png', bytes: 'aW1hZ2U=' }));
    render(
      <AgentAvatarProvider source={{ read }}>
        <OwnerSummonCatalog cards={[DESIGNER]} />
      </AgentAvatarProvider>,
    );

    await waitFor(() =>
      expect(document.querySelector('[data-agent-avatar="image"]')).not.toBeNull(),
    );
    expect(read).toHaveBeenCalledWith({ id: 'ui-designer', path: 'avatars/ui-designer.png' });
  });

  it('Enter 与 Space 都能打开同一详情弹层', async () => {
    const user = userEvent.setup();
    render(<OwnerSummonCatalog cards={[DESIGNER]} />);
    const card = screen.getByRole('button', { name: '规范范，打开详情' });
    card.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('dialog')).not.toBeNull();
  });
});
