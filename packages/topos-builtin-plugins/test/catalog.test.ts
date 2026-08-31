import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import { BUILTIN_PLUGIN_MODULES } from '@/catalog';

describe('官方插件目录', () => {
  it('目录与发行依赖逐项一致，不限制官方插件数量', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const declared = Object.keys(pkg.dependencies).filter((name) =>
      name.startsWith('@topos/plugin-'),
    );
    expect(BUILTIN_PLUGIN_MODULES.map((one) => one.manifest.id).sort()).toEqual(declared.sort());
  });

  it('目录不可变，组合根只能读取同一份发行事实', () => {
    expect(Object.isFrozen(BUILTIN_PLUGIN_MODULES)).toBe(true);
  });

  it('每个插件标识只出现一次', () => {
    const ids = BUILTIN_PLUGIN_MODULES.map((one) => one.manifest.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
