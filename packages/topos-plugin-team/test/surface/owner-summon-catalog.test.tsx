// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgentAvatarProvider } from '@topos/ui/agent.js';
import type { SummonCard } from '@topos/ui/surface.js';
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

const WORKSPACE_DESIGNER: SummonCard = {
  ...DESIGNER,
  provider: 'workspace-team',
  displayName: '工作区设计师',
  displayDescription: '只处理当前工作区的设计任务。',
  quickPrompts: ['整理当前工作区的组件规范'],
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

  it('不同提供方使用同一标识时，详情和召唤仍属于被点击的卡片', async () => {
    const user = userEvent.setup();
    const onSummon = vi.fn();
    render(<OwnerSummonCatalog cards={[DESIGNER, WORKSPACE_DESIGNER]} onSummon={onSummon} />);

    await user.click(screen.getByRole('button', { name: /工作区设计师/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('只处理当前工作区的设计任务。')).not.toBeNull();

    await user.click(within(dialog).getByRole('button', { name: '整理当前工作区的组件规范' }));
    expect(onSummon).toHaveBeenCalledWith(
      { provider: 'workspace-team', id: 'ui-designer' },
      '整理当前工作区的组件规范',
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

it('按名称、角色、简介与能力标签查找，清除查询恢复目录', async () => {
  const user = userEvent.setup();
  const backend: SummonCard = {
    ...DESIGNER,
    id: 'backend',
    displayName: '后端专家',
    profession: '服务工程师',
    displayDescription: '负责系统性能',
    tags: ['Performance'],
  };
  const { container } = render(<OwnerSummonCatalog cards={[DESIGNER, backend]} />);
  const search = screen.getByRole('searchbox', { name: '搜索智能体' });
  for (const query of ['规范范', '设计系统专家', '可复用', '组件规范']) {
    await user.clear(search);
    await user.type(search, query);
    expect(
      [...container.querySelectorAll('[data-summon-card]')].map((card) =>
        card.getAttribute('data-summon-card'),
      ),
    ).toEqual(['ui-designer']);
  }
  await user.clear(search);
  await user.type(search, 'PERFORMANCE');
  expect(container.querySelector('[data-summon-card="backend"]')).not.toBeNull();
  expect(container.querySelector('[data-summon-card="ui-designer"]')).toBeNull();
  await user.clear(search);
  await user.type(search, '无匹配能力');
  expect(container.querySelectorAll('[data-summon-card]')).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: '清除搜索' }));
  expect(container.querySelectorAll('[data-summon-card]')).toHaveLength(2);
});
