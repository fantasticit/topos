import { describe, expect, it } from 'vitest';

import { enabledSkillSource } from '@/enabled-source';
import type { SkillSource } from '@/ports';

function memory(files: Readonly<Record<string, string>>): SkillSource {
  return {
    async load(name) {
      return files[name] ?? null;
    },
    async list() {
      return Object.keys(files);
    },
    async dirOf(name) {
      return name in files ? `/skills/${name}` : null;
    },
  };
}

describe('按停用集过滤的技能来源', () => {
  const inner = memory({ a: 'A', b: 'B', 'pack/c': 'C' });

  it('列表、正文与目录对停用的技能一致地消失，其余照旧', async () => {
    const source = enabledSkillSource(inner, new Set(['a']));

    expect(await source.list()).toEqual(['b', 'pack/c']);
    expect(await source.load('a')).toBeNull();
    expect(await source.dirOf?.('a')).toBeNull();
    expect(await source.load('b')).toBe('B');
    expect(await source.dirOf?.('b')).toBe('/skills/b');
  });

  it('命名空间技能不受裸名停用的影响', async () => {
    const source = enabledSkillSource(inner, new Set(['c']));

    expect(await source.load('pack/c')).toBe('C');
    expect(await source.list()).toContain('pack/c');
  });

  it('停用集为空时原样返回内层来源', () => {
    expect(enabledSkillSource(inner, new Set())).toBe(inner);
  });

  it('内层没有 dirOf 时不凭空造出 dirOf', () => {
    const bare: SkillSource = { load: async () => null, list: async () => [] };

    expect(enabledSkillSource(bare, new Set(['a'])).dirOf).toBeUndefined();
  });
});
