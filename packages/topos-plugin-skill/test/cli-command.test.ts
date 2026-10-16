import { describe, expect, it } from 'vitest';

import { parseSkillCommand } from '@/cli-command.js';

describe('技能命令参数', () => {
  it('三个动作由插件自己解析', () => {
    expect(parseSkillCommand(['list'])).toEqual({ input: { action: 'list' } });
    expect(parseSkillCommand(['remove', 'review'])).toEqual({
      input: { action: 'remove', name: 'review' },
    });
    expect(parseSkillCommand(['add', '/tmp/review', '--as', '走查', '--force'])).toEqual({
      input: { action: 'add', source: '/tmp/review', as: '走查', force: true },
    });
  });

  it('停用与启用各带一个技能名，缺名或多余参数被拒绝', () => {
    expect(parseSkillCommand(['disable', 'review'])).toEqual({
      input: { action: 'disable', name: 'review' },
    });
    expect(parseSkillCommand(['enable', 'review'])).toEqual({
      input: { action: 'enable', name: 'review' },
    });
    expect(parseSkillCommand(['disable'])).toHaveProperty('error');
    expect(parseSkillCommand(['enable', 'a', 'b'])).toHaveProperty('error');
  });

  it('缺动作、缺参数与多余参数均由插件拒绝', () => {
    expect(parseSkillCommand([])).toHaveProperty('error');
    expect(parseSkillCommand(['remove'])).toHaveProperty('error');
    expect(parseSkillCommand(['list', 'extra'])).toHaveProperty('error');
    expect(parseSkillCommand(['add', '/tmp/review', '--unknown'])).toHaveProperty('error');
  });
});
