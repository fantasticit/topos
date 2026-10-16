import { describe, expect, it } from 'vitest';

import type { SkillSurfaceItem } from '@/browser';
import { AVATAR_TONES, resolveTab, tabsOf, toneOf, visibleItems } from '@/surface/skill-model';

const items: readonly SkillSurfaceItem[] = [
  { name: 'a', description: '处理表格', enabled: true },
  { name: 'b', preset: true, enabled: false },
  { name: 'c', origin: 'user', enabled: true },
  { name: 'd', origin: 'user', enabled: false },
  { name: 'e', origin: 'workspace' },
];

describe('技能目录的纯模型', () => {
  it('同名永远同色，且只落在八档色调之内', () => {
    expect(toneOf('minimax-docx')).toBe(toneOf('minimax-docx'));
    for (const name of ['a', 'b', '技能', 'create-topos-plugin', 'x'.repeat(50)]) {
      expect(AVATAR_TONES).toContain(toneOf(name));
    }
    expect(
      new Set(['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta'].map(toneOf))
        .size,
    ).toBeGreaterThan(2);
  });

  it('页签只列有技能的来源，全部永远在，已停用按停用集计数', () => {
    expect(tabsOf(items)).toEqual([
      { id: 'all', count: 5 },
      { id: 'builtin', count: 2 },
      { id: 'user', count: 2 },
      { id: 'workspace', count: 1 },
      { id: 'disabled', count: 2 },
    ]);
    expect(tabsOf([{ name: 'x' }]).map((tab) => tab.id)).toEqual(['all', 'builtin']);
  });

  it('enabled 缺省视为启用', () => {
    expect(tabsOf([{ name: 'x' }]).some((tab) => tab.id === 'disabled')).toBe(false);
  });

  it('所选页签被清空时回到全部', () => {
    expect(resolveTab('disabled', items)).toBe('disabled');
    expect(
      resolveTab(
        'disabled',
        items.filter((item) => item.enabled !== false),
      ),
    ).toBe('all');
    expect(resolveTab('workspace', items.slice(0, 2))).toBe('all');
  });

  it('先按页签再按关键字过滤，名称与说明都可命中', () => {
    expect(visibleItems(items, 'disabled', '').map((item) => item.name)).toEqual(['b', 'd']);
    expect(visibleItems(items, 'user', '').map((item) => item.name)).toEqual(['c', 'd']);
    expect(visibleItems(items, 'all', '表格').map((item) => item.name)).toEqual(['a']);
    expect(visibleItems(items, 'user', '表格')).toEqual([]);
    expect(visibleItems(items, 'all', 'D').map((item) => item.name)).toEqual(['d']);
  });
});
