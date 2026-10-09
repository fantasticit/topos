/**
 * 开放召唤引用（硬切 C6-3 / G4）：`{ provider, id }`，平台只认识专家包这一种来源。
 */
import { describe, expect, it } from 'vitest';

import {
  EXPERT_PACKAGE_SUMMON_PROVIDER,
  SUMMON_SHAPES,
  sameSummonRef,
  summonRefOf,
} from '@/protocol/summon';
import { expertPackageShapeOf } from '@/expert/package';

describe('召唤引用的防御性解码', () => {
  it('提供方与标识都在且非空才算一个引用，两栏都去首尾空白', () => {
    expect(summonRefOf({ provider: ' @fixture/plugin ', id: ' a ' })).toEqual({
      provider: '@fixture/plugin',
      id: 'a',
    });
    expect(summonRefOf({ provider: EXPERT_PACKAGE_SUMMON_PROVIDER, id: 'p' })).toEqual({
      provider: 'expert-package',
      id: 'p',
    });
  });

  it.each([
    ['旧形状（kind + id）', { kind: 'expert', id: 'a' }],
    ['缺提供方', { id: 'a' }],
    ['空标识', { provider: 'x', id: '  ' }],
    ['非字符串', { provider: 1, id: 'a' }],
    ['数组', ['x', 'a']],
    ['null', null],
    ['超长标识', { provider: 'x', id: 'a'.repeat(257) }],
  ])('%s 一律按"不带"处理', (_label, raw) => {
    expect(summonRefOf(raw)).toBeUndefined();
  });

  it('同一位：提供方与标识都相同；不带与不带也相同', () => {
    expect(sameSummonRef({ provider: 'x', id: 'a' }, { provider: 'x', id: 'a' })).toBe(true);
    expect(sameSummonRef({ provider: 'x', id: 'a' }, { provider: 'y', id: 'a' })).toBe(false);
    expect(sameSummonRef(null, undefined)).toBe(true);
    expect(sameSummonRef(null, { provider: 'x', id: 'a' })).toBe(false);
  });
});

describe('专家包在召唤目录里的形状', () => {
  it('带名单的资产格式是一组，其余是一位', () => {
    expect([...SUMMON_SHAPES]).toEqual(['agent', 'group']);
    expect(expertPackageShapeOf({ kind: 'team' })).toBe('group');
    expect(expertPackageShapeOf({ kind: 'agent' })).toBe('agent');
  });
});
