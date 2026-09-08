import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { assetsOf } from '@/features/skill-catalog/data/asset-adapter.js';
import { slashPicks } from '@/features/skill-catalog/model/slash-picker.js';
import { SkillCards } from '@/features/skill-catalog/ui/SkillCards.js';
import { SkillPicker } from '@/features/skill-catalog/ui/SkillPicker.js';
import { SkillAvatarProvider } from '@/features/skill-catalog/ui/SkillAvatar.js';
import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';

afterEach(cleanup);

it('三个入口使用同一生效来源并共享头像加载', async () => {
  const avatar = { workspaceId: 'one', name: 'notes', path: 'icon.png', revision: 'v1' };
  const items = [{ name: 'notes', displayName: '备忘录', avatar }];
  const assets = assetsOf(items, [], 'one');
  const source = { read: vi.fn(async () => ({ mediaType: 'image/png', bytes: 'aWNvbg==' })) };
  const view = render(
    <SkillAvatarProvider source={source}>
      <SkillCards items={items} />
      <SkillPicker
        skills={assets}
        query=""
        onQuery={() => undefined}
        onPick={() => undefined}
        onManage={() => undefined}
      />
      <SlashPicker
        items={slashPicks({ skills: assets, experts: [], needle: '' })}
        active={0}
        onHover={() => undefined}
        onPick={() => undefined}
      />
    </SkillAvatarProvider>,
  );
  await waitFor(() =>
    expect(view.container.querySelectorAll('[data-skill-avatar="image"]')).toHaveLength(3),
  );
  expect(source.read).toHaveBeenCalledTimes(1);
  expect(source.read).toHaveBeenCalledWith(avatar);
  expect(
    new Set(Array.from(view.container.querySelectorAll('img'), (image) => image.src)).size,
  ).toBe(1);
});
