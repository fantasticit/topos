import { expect, it } from 'vitest';
import { settingsNavOf } from '@/app/composition/settings-nav.js';
import { SYSTEM_SETTINGS_PAGES } from '@/app/composition/system-settings-pages.js';

it('关于在所有分组之后独立出现，且不重复注册', () => {
  const sections = settingsNavOf(['user', 'model', 'diagnostics'], [], SYSTEM_SETTINGS_PAGES);
  expect(sections.at(-1)?.items.map((item) => item.key)).toEqual(['about']);
  expect(
    sections.flatMap((section) => section.items).filter((item) => item.key === 'about'),
  ).toHaveLength(1);
});
