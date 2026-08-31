import { expect, it } from 'vitest';
import { parseLegacySkillReference } from '@/ui/legacy-reference.js';
it('旧日志的技能胶囊恢复独立于当前命令表', () => {
  expect(parseLegacySkillReference('/deploy prod')).toEqual({
    id: 'deploy',
    label: 'deploy',
    rest: 'prod',
  });
  expect(parseLegacySkillReference('  /research  ')).toEqual({
    id: 'research',
    label: 'research',
    rest: '',
  });
  expect(parseLegacySkillReference('/')).toBeUndefined();
  expect(parseLegacySkillReference('正常正文')).toBeUndefined();
});
