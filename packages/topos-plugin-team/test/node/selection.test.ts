import { describe, expect, it } from 'vitest';
import { resolveLegacyTeamSelection } from '@/node/selection';

describe('团队兼容选择归插件解析', () => {
  it('只有缺失文档读取初始环境配置，旧文档空值明确不带团队', () => {
    expect(resolveLegacyTeamSelection(null, { TOPOS_TEAM: ' initial ' })).toEqual({
      kind: 'team',
      id: 'initial',
    });
    expect(resolveLegacyTeamSelection({ team: ' saved ' }, { TOPOS_TEAM: 'initial' })).toEqual({
      kind: 'team',
      id: 'saved',
    });
    expect(resolveLegacyTeamSelection({ team: null }, { TOPOS_TEAM: 'initial' })).toBeUndefined();
    expect(resolveLegacyTeamSelection({}, { TOPOS_TEAM: 'initial' })).toBeUndefined();
    expect(
      resolveLegacyTeamSelection({ summoned: null }, { TOPOS_TEAM: 'initial' }),
    ).toBeUndefined();
    expect(resolveLegacyTeamSelection(null, { TOPOS_TEAM: '  ' })).toBeUndefined();
  });
});
