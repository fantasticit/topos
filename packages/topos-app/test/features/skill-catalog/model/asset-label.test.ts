/**
 * **一行资产叫什么：人名 · 职业。**
 *
 * `/` 唤起的那份清单此前显示的是文件名（`engineer`、`product-director`），而后台
 * 每一条都带着 `displayName` 与 `profession`——用户读到的是一排标识符，那些字段
 * 一个都没上屏。
 *
 * 三条边界各对应一种真实的资产形态：两栏填了同一个词、只填了一栏、两栏都没填。
 */
import { describe, expect, it } from 'vitest';

import { personLabelOf } from '@/features/skill-catalog/model/asset-label.js';

describe('一行资产的名字', () => {
  it('人名与职业都有时并成一行', () => {
    expect(
      personLabelOf({ displayName: '寇豆码', profession: '开发工程师', fallback: 'engineer' }),
    ).toBe('寇豆码 · 开发工程师');
  });

  it('两栏填了同一个词时只写一次——重复是噪音', () => {
    expect(
      personLabelOf({ displayName: '架构师', profession: '架构师', fallback: 'architect' }),
    ).toBe('架构师');
  });

  it('只有一栏时写那一栏，不留一个孤零零的间隔号', () => {
    expect(personLabelOf({ displayName: '寇豆码', fallback: 'engineer' })).toBe('寇豆码');
    expect(personLabelOf({ profession: '开发工程师', fallback: 'engineer' })).toBe('开发工程师');
  });

  /** 技能与团队没有这两栏，它们走的就是这条路。 */
  it('两栏都没有时退到标识，而不是留一行空白', () => {
    expect(personLabelOf({ fallback: 'my-skill' })).toBe('my-skill');
    expect(personLabelOf({ displayName: '  ', profession: '', fallback: 'my-skill' })).toBe(
      'my-skill',
    );
  });
});
