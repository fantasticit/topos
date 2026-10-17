import { describe, expect, it } from 'vitest';

import {
  forgetDisabledSkill,
  readDisabledSkills,
  readSkillState,
  setSkillEnabled,
  skillStateKey,
} from '@/state';

import { memoryDocStore } from '@topos/core/testing';

describe('技能停用集', () => {
  it('没有文档时没有停用任何技能，且不算错误', async () => {
    const docs = memoryDocStore();

    expect(await readSkillState(docs, 'u1')).toEqual({ disabled: new Set(), error: false });
  });

  it('停用后可读回，再启用后移除；重复停用不产生重复项', async () => {
    const docs = memoryDocStore();

    await setSkillEnabled(docs, 'u1', 'b', false);
    await setSkillEnabled(docs, 'u1', 'a', false);
    await setSkillEnabled(docs, 'u1', 'a', false);
    expect([...(await readDisabledSkills(docs, 'u1'))].sort()).toEqual(['a', 'b']);
    expect(JSON.parse(docs.entries.get(skillStateKey('u1')) ?? '{}')).toEqual({
      version: 1,
      disabled: ['a', 'b'],
    });

    await setSkillEnabled(docs, 'u1', 'a', true);
    expect([...(await readDisabledSkills(docs, 'u1'))]).toEqual(['b']);
  });

  it('停用集按用户隔离', async () => {
    const docs = memoryDocStore();

    await setSkillEnabled(docs, 'u1', 'a', false);

    expect((await readDisabledSkills(docs, 'u2')).size).toBe(0);
  });

  it.each([
    ['JSON 不合法', '{oops'],
    ['版本不识', JSON.stringify({ version: 9, disabled: ['a'] })],
    ['disabled 不是字符串数组', JSON.stringify({ version: 1, disabled: [1] })],
  ])('文档损坏（%s）时按全部启用处理并报错误，而不是抛出', async (_label, raw) => {
    const docs = memoryDocStore();
    docs.entries.set(skillStateKey('u1'), raw);

    expect(await readSkillState(docs, 'u1')).toEqual({ disabled: new Set(), error: true });
  });

  it('损坏的文档被一次新的停用操作整体改写为合法内容', async () => {
    const docs = memoryDocStore();
    docs.entries.set(skillStateKey('u1'), '{oops');

    await setSkillEnabled(docs, 'u1', 'a', false);

    expect(await readSkillState(docs, 'u1')).toEqual({ disabled: new Set(['a']), error: false });
  });

  it('并发的停用不丢更新', async () => {
    const docs = memoryDocStore();

    await Promise.all(['a', 'b', 'c', 'd'].map((name) => setSkillEnabled(docs, 'u1', name, false)));

    expect([...(await readDisabledSkills(docs, 'u1'))].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('遗忘一个名字只移除它自己，且名字不在时不写盘', async () => {
    const docs = memoryDocStore();
    await setSkillEnabled(docs, 'u1', 'a', false);
    await setSkillEnabled(docs, 'u1', 'b', false);

    await forgetDisabledSkill(docs, 'u1', 'a');
    expect([...(await readDisabledSkills(docs, 'u1'))]).toEqual(['b']);

    const before = docs.entries.get(skillStateKey('u1'));
    await forgetDisabledSkill(docs, 'u1', 'zzz');
    expect(docs.entries.get(skillStateKey('u1'))).toBe(before);
  });

  it('拒绝不安全的技能名与用户标识', async () => {
    const docs = memoryDocStore();

    await expect(setSkillEnabled(docs, 'u1', '../x', false)).rejects.toThrow();
    await expect(setSkillEnabled(docs, '../u', 'a', false)).rejects.toThrow();
  });
});

describe('技能停用集的落点', () => {
  it('键等于改动前的字面量，用户已有的停用记录不搬家', () => {
    expect(skillStateKey('u1')).toBe('users/u1/skills/state.json');
  });
});
