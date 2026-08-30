import { describe, expect, it } from 'vitest';

import { BUILTIN_PLUGIN_MODULES } from '@/catalog';

describe('官方插件目录', () => {
  it('登记全部十四个官方插件，且目录本身不拥有业务实现', () => {
    expect(BUILTIN_PLUGIN_MODULES).toHaveLength(14);
    expect(
      BUILTIN_PLUGIN_MODULES.every((one) => one.manifest.id.startsWith('@topos/plugin-')),
    ).toBe(true);
  });

  it('目录不可变，组合根只能读取同一份发行事实', () => {
    expect(Object.isFrozen(BUILTIN_PLUGIN_MODULES)).toBe(true);
  });

  it('每个插件标识只出现一次', () => {
    const ids = BUILTIN_PLUGIN_MODULES.map((one) => one.manifest.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
