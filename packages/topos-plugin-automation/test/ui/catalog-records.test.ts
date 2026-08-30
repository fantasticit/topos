import { describe, expect, it } from 'vitest';

import { skillsFromCatalog, summonsFromCatalog } from '@/ui/catalog-records.js';

describe('定时任务的扩展目录消费者', () => {
  it('接收技能来源的新旧条目，并丢弃不可选择的数据', () => {
    const rows = skillsFromCatalog(
      [
        {
          owner: '@topos/plugin-skill',
          items: ['research', { name: 'review', description: '说明' }, { missing: true }, '', null],
        },
      ],
      'w2',
    );
    expect(
      rows.map((row) => ({ id: row.id, kind: row.kind, workspaceId: row.workspaceId })),
    ).toEqual([
      { id: 'research', kind: 'skill', workspaceId: 'w2' },
      { id: 'review', kind: 'skill', workspaceId: 'w2' },
    ]);
    expect(skillsFromCatalog([{ owner: 'broken', items: {} }], 'w2')).toEqual([]);
  });

  it('聚合专家与团队来源，保留成员和技能关联', () => {
    const rows = summonsFromCatalog([
      {
        owner: '@topos/plugin-subagent',
        items: { experts: [{ id: 'expert', lead: 'leader', members: [], skills: ['research'] }] },
      },
      {
        owner: '@topos/plugin-team',
        items: [
          {
            kind: 'team',
            id: 'group',
            source: 'team-md',
            members: ['one', { id: 'two' }, { name: 'three' }],
            skills: [],
          },
        ],
      },
    ]);
    expect(
      rows.map(({ id, kind, lead, members, skills, source }) => ({
        id,
        kind,
        lead,
        members,
        skills,
        source,
      })),
    ).toEqual([
      {
        id: 'expert',
        kind: 'expert',
        lead: 'leader',
        members: [],
        skills: ['research'],
        source: 'package',
      },
      {
        id: 'group',
        kind: 'team',
        lead: 'group',
        members: ['one', 'two', 'three'],
        skills: [],
        source: 'team-md',
      },
    ]);
    expect(
      summonsFromCatalog([
        { owner: 'broken', items: [{ kind: 'team' }, { kind: 'unknown', id: 'x' }] },
      ]),
    ).toEqual([]);
  });
});
