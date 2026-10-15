import { describe, expect, it } from 'vitest';

import { createMemberRegistry } from '@/member-registry';
import { TEAM_CONFIG_KEY } from '@/runtime';
import { MEMBER_ASSIGNEE_KIND, type TeamConfig } from '@/types';
import { createTeamWorkExecutorProvider } from '@/work-executor';

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  charter: '完成交付。',
  leader: 'planner',
  members: [{ name: '撰稿', expert: 'writer' }],
};

describe('Team 工作执行槽协调贡献', () => {
  it('选中团队时由同一个 handle 原子贡献 member 执行体、模型分支与 gate', () => {
    const handle = createTeamWorkExecutorProvider(() => createMemberRegistry()).create({
      run: {} as never,
      config: {
        extensions: {
          [TEAM_CONFIG_KEY]: {
            actor: { team: TEAM.name, role: 'leader' },
            config: TEAM,
          },
        },
      },
    });

    expect(Object.keys(handle.executors)).toEqual([MEMBER_ASSIGNEE_KIND]);
    expect(handle.coordination?.assignees?.map((one) => one.name)).toEqual(['member']);
    expect(handle.coordination?.assignees?.[0]?.parse({ member: '撰稿' })).toMatchObject({
      kind: 'extension',
      extKind: MEMBER_ASSIGNEE_KIND,
    });
    expect(handle.coordination?.gate).toBeTypeOf('function');
  });

  it('未选团队时不读取名册，且既不登记 member 也不贡献空 coordination', () => {
    let memberReads = 0;
    const handle = createTeamWorkExecutorProvider(() => {
      memberReads += 1;
      return undefined;
    }).create({ run: {} as never, config: {} });

    expect(handle.executors).toEqual({});
    expect(handle).not.toHaveProperty('coordination');
    expect(memberReads).toBe(0);
  });

  it('已选团队但会话名册缺失时整体拒绝，不返回部分 coordination', () => {
    const provider = createTeamWorkExecutorProvider(() => undefined);
    expect(() =>
      provider.create({
        run: {} as never,
        config: {
          extensions: {
            [TEAM_CONFIG_KEY]: {
              actor: { team: TEAM.name, role: 'leader' },
              config: TEAM,
            },
          },
        },
      }),
    ).toThrow(/名册/u);
  });
});
