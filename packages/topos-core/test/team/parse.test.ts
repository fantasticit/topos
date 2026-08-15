/**
 * `TEAM.md` 的解析（tasks 4.1 / 4.2）。
 *
 * 本文件钉住的核心不是「能读出团长与成员」，而是**读不出来时会怎样**：
 * 一份坏掉的团队配置若静默退化成一个「没有约束的团队」，编排权就凭空消失了
 * ——成员可以随便指派别人，而没有任何地方会报错。因此每一种损坏都必须落到
 * 一个带 `team-invalid` 的 `TeamError` 上。
 *
 * 另一半是审计：**运行时没有"新建团队"这条路径**。团队由用户编排、可版本化，
 * 模型只能召集一个已存在的团队；能在运行时拼出一个 `TeamConfig` 的函数一旦存在，
 * 「上次是谁干的」就永远答不出来。
 */
import { describe, expect, it } from 'vitest';

import * as authorityModule from '@/team/authority';
import * as parseModule from '@/team/parse';
import { assertTeamExpertsExist, parseTeamConfig } from '@/team/parse';
import { TeamError, type TeamErrorCode } from '@/team/types';

/** 取回抛出的 `TeamError` 本身——只断言"抛了"会漏掉 code 这处契约。 */
function caught(run: () => unknown): TeamError {
  try {
    run();
  } catch (error) {
    if (error instanceof TeamError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 TeamError，但调用正常返回了——静默退化正是本文件要防的事');
}

const FULL = [
  '---',
  'name: review-team',
  'description: 变更评审团',
  'leader: tech-lead',
  'skills: review-checklist, deploy',
  'workflows: pr-review',
  '---',
  '',
  '## 团章',
  '',
  '目标：把每一个变更评到能上线。',
  '验收标准：三名成员各自给出结论且无阻断项。',
  '',
  '## 成员',
  '',
  '- 前端: frontend-expert [可写]',
  '- 后端: backend-expert',
  '',
].join('\n');

describe('团队配置解析', () => {
  it('团长、成员及各自专家配置、团专属技能与流程都读得出来', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    expect(team.name).toBe('review-team');
    expect(team.description).toBe('变更评审团');
    expect(team.leader).toBe('tech-lead');
    expect(team.members).toEqual([
      { name: '前端', expert: 'frontend-expert', writable: true },
      { name: '后端', expert: 'backend-expert' },
    ]);
    expect(team.skills).toEqual(['review-checklist', 'deploy']);
    expect(team.workflows).toEqual(['pr-review']);
    // 团章是唯一的共享真相，必须整段留着，不能只留标题。
    expect(team.charter).toContain('目标：把每一个变更评到能上线。');
    expect(team.charter).toContain('验收标准：三名成员各自给出结论且无阻断项。');
  });

  it('解析**不替配置补缺省**：没写 [可写] 就是没写，不是 false', () => {
    // 缺省若在两个地方各填一次，迟早有一处填成别的值，而两处都"看起来对"。
    const team = parseTeamConfig(FULL, 'review-team');

    expect(team.members[1]?.writable).toBeUndefined();
    expect(Object.hasOwn(team.members[1] as object, 'writable')).toBe(false);
  });

  it('没写 skills / workflows 时字段缺席，而不是空表', () => {
    const team = parseTeamConfig(
      ['---', 'name: t', 'description: d', 'leader: l', '---', '## 团章', 'c', '## 成员', '- a: e']
        .join('\n')
        .concat('\n'),
      't',
    );

    expect(team.skills).toBeUndefined();
    expect(team.workflows).toBeUndefined();
  });

  it('同一个专家可以出现在两个成员位置上——成员名唯一，专家名不必', () => {
    const team = parseTeamConfig(
      [
        '---',
        'name: t',
        'description: d',
        'leader: l',
        '---',
        '## 团章',
        'c',
        '## 成员',
        '- a: e',
        '- b: e',
      ].join('\n'),
      't',
    );

    expect(team.members.map((member) => member.expert)).toEqual(['e', 'e']);
  });

  it('解析结果是冻结的：拿到手之后没人能往里塞一个成员', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    expect(Object.isFrozen(team)).toBe(true);
    expect(Object.isFrozen(team.members)).toBe(true);
    expect(() => {
      (team.members as unknown as unknown[]).push({ name: 'x', expert: 'y' });
    }).toThrow();
  });
});

describe('配置损坏一律显式报错，绝不退化成一个没有约束的团队', () => {
  /** 每一行都是一种真实会发生的损坏形态，逐项列举而不是抽样。 */
  const broken: { readonly why: string; readonly text: string; readonly code: TeamErrorCode }[] = [
    { why: '整份是空的', text: '', code: 'team-invalid' },
    { why: '没有 frontmatter', text: '## 团章\nc\n## 成员\n- a: e', code: 'team-invalid' },
    {
      why: '缺团长',
      text: '---\nname: t\ndescription: d\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: '团长是空串',
      text: '---\nname: t\ndescription: d\nleader:\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: '缺 description',
      text: '---\nname: t\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: '团章整节缺失',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: '团章有标题但正文是空的',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\n\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: '成员整节缺失',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc',
      code: 'team-invalid',
    },
    {
      why: '成员节一个人都没有',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n',
      code: 'team-invalid',
    },
    {
      why: '成员名重复',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e1\n- a: e2',
      code: 'team-invalid',
    },
    {
      why: '成员行没写专家名',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a',
      code: 'team-invalid',
    },
    {
      why: '成员节里混进一句自然语言（不是列表项）',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e\n还有一个前端同学',
      code: 'team-invalid',
    },
    {
      why: '成员行带了不认识的标记（把 [可写] 拼错）',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e [可寫入]',
      code: 'team-invalid',
    },
    {
      why: '专家名含路径分隔符',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: ../../etc/x',
      code: 'team-invalid',
    },
    {
      why: '团长名含路径分隔符',
      text: '---\nname: t\ndescription: d\nleader: ../x\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: 'frontmatter 里有解析不了的行',
      text: '---\nname: t\ndescription: d\nleader: l\n这不是键值\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: 'frontmatter 键拼错（leadr）——静默忽略等于团长凭空消失',
      text: '---\nname: t\ndescription: d\nleader: l\nskils: a\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: '出现不认识的章节——静默丢掉等于用户写的东西没人读',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e\n## 备注\nx',
      code: 'team-invalid',
    },
    {
      why: '正文里有游离在任何章节之外的文字',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n随便写点什么\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
  ];

  for (const entry of broken) {
    it(`${entry.why} → ${entry.code}`, () => {
      expect(caught(() => parseTeamConfig(entry.text, 't')).code).toBe(entry.code);
    });
  }

  it('配置自称的名字与登记名不符时报错，不静默以任一方为准', () => {
    // 静默以文件名为准，会让一份被复制粘贴后忘了改名的配置悄悄顶替另一个团队。
    expect(caught(() => parseTeamConfig(FULL, 'other-team')).code).toBe('team-invalid');
  });
});

describe('成员引用了不存在的专家名', () => {
  /**
   * **不在解析处校验**：解析是一次纯文本转换，手里没有专家清单；要校验就得让它
   * 变成异步、或者注入一份注册表，于是"哪些专家存在"这件事就有了两处判定。
   * 代价必须补上——这里给出一个**显式的、纯的**校验，装配点在实例化团队前调用它。
   */
  it('校验函数在专家清单里找不到成员的专家时报错，并把不认识的名字列出来', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    const error = caught(() => {
      assertTeamExpertsExist(team, ['tech-lead', 'frontend-expert']);
    });

    expect(error.code).toBe('team-invalid');
    expect(error.message).toContain('backend-expert');
  });

  it('团长的专家配置不存在时同样报错——团长缺席比成员缺席更致命', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    expect(
      caught(() => {
        assertTeamExpertsExist(team, ['frontend-expert', 'backend-expert']);
      }).message,
    ).toContain('tech-lead');
  });

  it('全部存在时安静通过', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    expect(() => {
      assertTeamExpertsExist(team, ['tech-lead', 'frontend-expert', 'backend-expert']);
    }).not.toThrow();
  });
});

describe('审计：运行时没有"新建团队"这条路径', () => {
  /**
   * 团队若能在运行时被拼出来，每次组出来的阵容都不一样，事后没人答得出"上次是谁干的"。
   * 因此本阶段交付的两个模块里，**唯一能产出 `TeamConfig` 的入口是"解析一份用户写的文本"**。
   */
  it('团队模块没有导出任何构造 / 注册 / 修改团队的入口', () => {
    const surface = [...Object.keys(parseModule), ...Object.keys(authorityModule)];

    for (const name of surface) {
      expect(name).not.toMatch(/^(create|new|make|define|register|add|save|update|delete)/i);
    }
  });

  it('产出 TeamConfig 的入口有且只有一个，且必须喂给它一段文本', () => {
    const producers = Object.entries(parseModule).filter(
      ([name]) => typeof (parseModule as Record<string, unknown>)[name] === 'function',
    );

    expect(producers.map(([name]) => name).sort()).toEqual([
      'assertTeamExpertsExist',
      'parseTeamConfig',
    ]);
    // 没有文本就没有团队：无参调用不会返回一个"空团队"，而是抛错。
    expect(() => (parseTeamConfig as (...args: unknown[]) => unknown)()).toThrow();
  });

  it('判定模块只导出判定，不导出任何能改团队的东西', () => {
    expect(
      Object.entries(authorityModule)
        .filter(([, value]) => typeof value === 'function')
        .map(([name]) => name)
        .sort(),
    ).toEqual(['authorize']);
  });
});
