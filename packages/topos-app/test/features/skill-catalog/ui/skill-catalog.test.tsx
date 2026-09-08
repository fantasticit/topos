import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';

import { SkillCatalog } from '@/features/skill-catalog/ui/AssetCatalog';
import { SkillAvatarProvider } from '@/features/skill-catalog/ui/SkillAvatar';
import { asAssets } from '@/features/skill-catalog/data/assets-parse';
import { filterListedAssets } from '@/features/skill-catalog/model/asset-catalog';

afterEach(cleanup);

it('使用技能与查看详情是两个独立动作，使用时只提交技能标识', async () => {
  const user = userEvent.setup();
  const onUse = vi.fn();
  const onOpen = vi.fn();
  const item = { name: 'local-skill', displayName: '本地技能', description: '用途说明' };
  render(<SkillCatalog items={[item]} onOpen={onOpen} onUse={onUse} />);

  await user.click(screen.getByRole('button', { name: `使用${item.displayName}` }));
  expect(onUse.mock.calls).toEqual([[item.name]]);
  expect(onOpen).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: `查看${item.displayName}` }));
  expect(onOpen.mock.calls).toEqual([['skill', item.name]]);
});

it('展示名参与搜索，元数据头像经过解析和加载后取代首字，坏图回退且不影响使用', async () => {
  const avatar = { workspaceId: 'w1', name: 'apple-notes', path: '_icon.png', revision: 'v1' };
  const item = { name: avatar.name, displayName: '备忘录', description: '记录', avatar };
  const read = vi.fn(async () => ({ mediaType: 'image/png', bytes: 'aWNvbg==' }));
  const onUse = vi.fn();
  const items = filterListedAssets(asAssets([item]), item.displayName);
  render(
    <SkillAvatarProvider source={{ read }}>
      <SkillCatalog items={items} onUse={onUse} />
    </SkillAvatarProvider>,
  );
  await waitFor(() =>
    expect(document.querySelector('[data-skill-avatar="image"] img')).not.toBeNull(),
  );
  expect(read.mock.calls).toEqual([[avatar]]);
  fireEvent.error(document.querySelector('[data-skill-avatar="image"] img')!);
  expect(document.querySelector('[data-skill-avatar="image"]')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: `使用${item.displayName}` }));
  expect(onUse.mock.calls).toEqual([[item.name]]);
});

it('键盘触发使用按钮只执行一次，不打开详情', async () => {
  const user = userEvent.setup();
  const onUse = vi.fn();
  const onOpen = vi.fn();
  render(<SkillCatalog items={[{ name: 'gmail' }]} onUse={onUse} onOpen={onOpen} />);
  screen.getByRole('button', { name: '使用gmail' }).focus();
  await user.keyboard('{Enter}');
  expect(onUse.mock.calls).toEqual([['gmail']]);
  expect(onOpen).not.toHaveBeenCalled();
});
