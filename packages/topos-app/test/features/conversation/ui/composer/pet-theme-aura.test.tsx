import { describe, expect, it } from 'vitest';

import { themeAuraOf } from '@/features/conversation/ui/composer/PetThemeAura.js';
import { BUILT_IN_ANIMATED_PETS, DEFAULT_DESKTOP_PET } from '@/features/preferences/model/index.js';

const AURA = { halo: '/aura/halo.webp', particles: '/aura/particles.webp' };
const BUILTIN = { ...BUILT_IN_ANIMATED_PETS[0]!, aura: AURA };

describe('主题光效的归属', () => {
  it('启用中的内置宠物使用自己的主题光效', () => {
    expect(themeAuraOf(BUILTIN, false)).toBe(AURA);
  });

  it('设置页预览不带主题光效', () => {
    expect(themeAuraOf(BUILTIN, true)).toBeUndefined();
  });

  it('用户安装的宠物即使带着光效字段也保持通用任务光效', () => {
    expect(themeAuraOf({ ...BUILTIN, origin: 'user' }, false)).toBeUndefined();
  });

  it('默认宠物也是插件提供的新版宠物，使用自己的主题光效', () => {
    expect(themeAuraOf(DEFAULT_DESKTOP_PET, false)).toEqual(DEFAULT_DESKTOP_PET.aura);
  });
});
