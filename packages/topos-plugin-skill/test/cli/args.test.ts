import { describe, expect, it } from 'vitest';
import { parseSkill } from '@/cli/args';

describe('skill 插件命令解析', () => {
  it('保留既有参数结构和缺参数拒绝语义', () => {
    expect(parseSkill(['add', '/tmp/skill', '--as', 'named', '--force'])).toEqual({
      kind: 'skill',
      action: 'add',
      source: '/tmp/skill',
      as: 'named',
      force: true,
    });
    expect(parseSkill(['list'])).toEqual({ kind: 'skill', action: 'list' });
    expect(parseSkill(['add'])).toMatchObject({ kind: 'usage-error' });
  });
});
