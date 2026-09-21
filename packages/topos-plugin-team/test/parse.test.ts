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

import * as authorityModule from '@/authority';
import { teamFromExpertPackage } from '@/from-package';
import * as parseModule from '@/parse';
import { assertTeamExpertsExist, assertTeamMembersExist, parseTeamConfig } from '@/parse';
import { TeamError, type TeamErrorCode } from '@/types';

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

  /**
   * 展示面（`topos-expert-market` 第 7 步）：**光标记与带值属性共用同一副方括号**，
   * 且两者可以同时出现在一行上。这条钉的是「加了展示面之后 `[可写]` 还认不认得」——
   * 权限被展示面挤掉的话，一个可写成员会静默变成只读，而配置看起来完好无损。
   */
  it('成员行的人名 / 职业 / 头像读得出来，且不影响 [可写]', () => {
    const text = FULL.replace(
      '- 前端: frontend-expert [可写]',
      '- 前端: frontend-expert [可写] [人名: 像素君] [职业: UI工程师] [头像: avatars/px.svg]',
    );
    const team = parseTeamConfig(text, 'review-team');

    expect(team.members[0]).toEqual({
      avatar: 'avatars/px.svg',
      displayName: '像素君',
      expert: 'frontend-expert',
      name: '前端',
      profession: 'UI工程师',
      writable: true,
    });
  });

  it('没写展示面的成员，那三栏缺席而不是空串——回退只在 display.ts 一处', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    for (const key of ['displayName', 'profession', 'avatar']) {
      expect(Object.hasOwn(team.members[1] as object, key), key).toBe(false);
    }
  });

  it('团队自己的展示面五栏读得出来', () => {
    const text = FULL.replace(
      'leader: tech-lead',
      'leader: tech-lead\ndisplayName: 评审小组\ndisplayDescription: 帮你看一遍\navatar: avatars/team.svg\ntags: 评审, 代码 质量\ncategory: engineering',
    );
    const team = parseTeamConfig(text, 'review-team');

    expect(team).toMatchObject({
      avatar: 'avatars/team.svg',
      category: 'engineering',
      displayDescription: '帮你看一遍',
      displayName: '评审小组',
      // 标签里带空格是正常的：它不进路径，所以不走 `assertName`
      tags: ['评审', '代码 质量'],
    });
    // 模型面那句话一个字不改
    expect(team.description).toBe('变更评审团');
  });

  /**
   * 「试试这样问我」那几句（`quickPrompts`）。**与 `tags` 同一种形态**：逗号分隔的
   * 文本表，不进路径因此不走 `assertName`，去重但保声明顺序——顺序是人写的，
   * 也是卡片上从上到下的顺序。
   *
   * 专家那一侧早就有这一栏（`ExpertConfig.quickPrompts`），团队这一侧此前表达不出来，
   * 于是同一张目录页上专家卡有开场白、团队卡永远没有，而没有任何一处说得出为什么。
   */
  it('quickPrompts 读得出来，去重且保声明顺序', () => {
    const text = FULL.replace(
      'leader: tech-lead',
      'leader: tech-lead\nquickPrompts: 帮我评审这次变更, 看看有没有阻断项, 帮我评审这次变更',
    );
    const team = parseTeamConfig(text, 'review-team');

    expect(team.quickPrompts).toEqual(['帮我评审这次变更', '看看有没有阻断项']);
  });

  it('没写 quickPrompts 时字段缺席，而不是空表——空表会在往返里凭空多出一行', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    expect(Object.hasOwn(team, 'quickPrompts')).toBe(false);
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
      // 静默丢掉的后果是名单上那一位没有人名，而没有任何地方会说为什么。
      why: '成员行带了不认识的带值属性（把 [人名] 写成 [姓名]）',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e [姓名: 小满]',
      code: 'team-invalid',
    },
    {
      why: '成员的带值属性写了键却没给值',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e [人名:  ]',
      code: 'team-invalid',
    },
    {
      why: '成员的同一个属性写了两次——哪一份算数没人答得出',
      text: '---\nname: t\ndescription: d\nleader: l\n---\n## 团章\nc\n## 成员\n- a: e [人名: 甲] [人名: 乙]',
      code: 'team-invalid',
    },
    {
      why: 'frontmatter 声明了 displayName 却没给值',
      text: '---\nname: t\ndescription: d\nleader: l\ndisplayName:  \n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: 'frontmatter 声明了 quickPrompts 却一条都没给',
      text: '---\nname: t\ndescription: d\nleader: l\nquickPrompts: , ,\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      // 闭集的意义就在这里：静默丢掉的后果是作者以为自己写了开场白，而卡片上什么都没有。
      why: 'quickPrompts 拼成 quickPrompt（少一个 s）——静默忽略等于开场白凭空消失',
      text: '---\nname: t\ndescription: d\nleader: l\nquickPrompt: 帮我评审\n---\n## 团章\nc\n## 成员\n- a: e',
      code: 'team-invalid',
    },
    {
      why: 'frontmatter 声明了 tags 却一条都没给',
      text: '---\nname: t\ndescription: d\nleader: l\ntags: , ,\n---\n## 团章\nc\n## 成员\n- a: e',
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

  /**
   * **运行时那一条只查成员**，理由整段写在 `assertTeamMembersExist` 上：一个专家团包
   * 的团长是被召唤的那一位，`expertPackageSource` 刻意不把他放进 `ExpertSource`，
   * 拿他去查必然查不到——而全仓没有任何一处按团长名去取专家配置。
   *
   * 两条并排放在一起，因为它们的差别**只有一行**，而那一行是本轮唯一被放松的判定。
   */
  it('运行时那一条：团长不在专家清单里照样通过，成员不在仍然报错', () => {
    const team = parseTeamConfig(FULL, 'review-team');

    expect(() => {
      assertTeamMembersExist(team, ['frontend-expert', 'backend-expert']);
    }).not.toThrow();
    expect(
      caught(() => {
        assertTeamMembersExist(team, ['tech-lead', 'frontend-expert']);
      }).message,
    ).toContain('backend-expert');
  });
});

/**
 * 用户实测撞上的那一条：**`leader` 要的是专家名，模型填了成员名**。
 *
 * 此前那句话只说「引用了不存在的专家：定位；已登记的有：debugger / implementer」——
 * 模型看到的是两份都不认识的名字，只能在里面猜一个。而现场其实**答得出来**：
 * 「定位」就写在这份配置的成员表里，它用的专家是 `debugger`。说不出这一句，
 * 一次必然的填错就要多耗一轮到几轮。
 */
describe('把成员名填到了专家位上时，要点破这件事', () => {
  const TEXT = [
    '---',
    'name: t',
    'description: d',
    'leader: 定位',
    '---',
    '',
    '## 团章',
    '',
    '把症状变成一条能复述的因果链。',
    '',
    '## 成员',
    '',
    '- 定位: debugger',
    '- 修复: implementer',
    '',
  ].join('\n');

  it('leader 填成成员名：说出它是成员名，并给出它对应的专家', () => {
    const config = parseTeamConfig(TEXT, 't');

    const error = caught(() => {
      assertTeamExpertsExist(config, ['debugger', 'implementer']);
    });

    expect(error.code).toBe('team-invalid');
    // 三样缺一不可：错在哪个名字、它其实是什么、该改成什么。
    expect(error.message).toMatch(/定位[\s\S]*成员名[\s\S]*debugger/);
  });

  it('成员行的专家位填成另一个成员名时同样点破', () => {
    const config = parseTeamConfig(TEXT.replace('- 修复: implementer', '- 修复: 定位'), 't');

    const error = caught(() => {
      assertTeamExpertsExist(config, ['debugger', 'implementer']);
    });

    expect(error.message).toMatch(/定位[\s\S]*成员名[\s\S]*debugger/);
  });

  it('只是把专家名拼错时不许说成"成员名"——这一句只在真是成员名时才给', () => {
    // 无条件追加这句提示的话，它在最常见的那种错（拼错一个字母）上是错的。
    const config = parseTeamConfig(TEXT.replace('leader: 定位', 'leader: debuger'), 't');

    const error = caught(() => {
      assertTeamExpertsExist(config, ['debugger', 'implementer']);
    });

    expect(error.message).not.toContain('成员名');
  });
});

/**
 * 章节标题**只认二级**，而模型写 `### 团章` / `# 团章` 是常事。
 *
 * 此前它撞到的是「正文里有游离在任何章节之外的文字：### 团章」——那句话里没有
 * 任何线索指向井号的数量，模型据它改，会去删自己刚写下的那一行标题，或者把整节
 * 挪个位置，然后再撞一次。更阴的是「团章写对、成员写成三级」：报出来的是
 * 「缺少 ## 成员 这一节」，而模型明明写了成员，于是它会再写一遍。
 */
describe('章节标题的级别写错时，要说得出"只认二级"', () => {
  const HEAD = '---\nname: t\ndescription: d\nleader: l\n---\n';
  const wrongLevel: { readonly why: string; readonly body: string; readonly named: string }[] = [
    { why: '整份用三级标题', body: '### 团章\nc\n### 成员\n- a: e', named: '团章' },
    { why: '整份用一级标题', body: '# 团章\nc\n# 成员\n- a: e', named: '团章' },
    { why: '团章对、成员写成三级', body: '## 团章\nc\n### 成员\n- a: e', named: '成员' },
  ];

  for (const entry of wrongLevel) {
    it(`${entry.why} → 报错里点出级别，并指名是哪一节`, () => {
      const error = caught(() => parseTeamConfig(HEAD + entry.body, 't'));

      expect(error.code).toBe('team-invalid');
      expect(error.message).toContain('二级');
      expect(error.message).toContain(entry.named);
    });
  }

  it('不认识的标题即便级别也不对，也要把认得的那两节列出来', () => {
    const error = caught(() =>
      parseTeamConfig(`${HEAD}#### 备注\nx\n## 团章\nc\n## 成员\n- a: e`, 't'),
    );

    expect(error.message).toContain('团章');
    expect(error.message).toContain('成员');
  });

  it('团章正文里的三级标题**照常合法**——序列化那一侧正是这么教模型的', () => {
    const team = parseTeamConfig(`${HEAD}## 团章\n### 目标\nc\n## 成员\n- a: e`, 't');

    expect(team.charter).toContain('### 目标');
  });
});

describe('审计：运行时没有"新建团队"这条路径', () => {
  /**
   * 团队若能在运行时被拼出来，每次组出来的阵容都不一样，事后没人答得出"上次是谁干的"。
   *
   * **产出 `TeamConfig` 的入口从一个变成了两个，而那条裁决没有松。** 新的那个是
   * `teamFromExpertPackage`（专家团包 → 团队，`topos-expert-market` 口子 ⑭）。
   * 判据不是"只有一个入口"，是**每个入口都必须先给它一份落盘的资产**：
   * 一个要一段用户写下的文本，另一个要一份读出来的名册。凭空造不出团队这件事
   * 由「无参调用一律抛」钉住，而不是由入口的个数钉住。
   */
  it('团队模块没有导出任何构造 / 注册 / 修改团队的入口', () => {
    const surface = [...Object.keys(parseModule), ...Object.keys(authorityModule)];

    for (const name of surface) {
      expect(name).not.toMatch(/^(create|new|make|define|register|add|save|update|delete)/i);
    }
  });

  it('产出 TeamConfig 的两个入口都要求先给它一份落盘的资产', () => {
    expect(
      Object.keys(parseModule)
        .filter((name) => typeof (parseModule as Record<string, unknown>)[name] === 'function')
        .sort(),
    ).toEqual(['assertTeamExpertsExist', 'assertTeamMembersExist', 'parseTeamConfig']);

    // 没有资产就没有团队：无参调用不会返回一个"空团队"，而是抛错。
    expect(() => (parseTeamConfig as (...args: unknown[]) => unknown)()).toThrow();
    expect(() => (teamFromExpertPackage as (...args: unknown[]) => unknown)()).toThrow();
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
