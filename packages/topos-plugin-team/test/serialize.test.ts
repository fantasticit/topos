/**
 * `TeamConfig` → `TEAM.md` 的序列化（`topos-team-runtime` tasks 1）。
 *
 * 它存在的唯一理由是 `team_create`：模型可以**写一份团队配置落盘**，随后再召集它。
 * P7 那条裁决（「专家团：配置，不是临时组队」）一个字都没被推翻——产出 `TeamConfig`
 * 的入口仍然只有 `parseTeamConfig(text)` 一条，变的只是这份文本可以由模型写。
 * 那三条审计用例因此原样留在 `parse.test.ts` 里，序列化住在**另一个模块**。
 *
 * 本文件钉的是**往返**，而不是"生成的字符串长什么样"：
 *
 *  - 断言字符串形状等于把文法抄成两份，改一个空格就得改一堆用例，而它一个 bug 都抓不到。
 *  - 往返抓得到真正的那一类：常量共用了，语义却漂了（多写一个空行、解析时被吃掉）。
 *
 * 另一半是**拒绝**。这个文法里有些内容表达不出来——团章里出现 `## 标题` 与出现一个新
 * 章节在词法上是同一件事，成员名里出现 `:` 与分隔符是同一件事。写出去再让解析器报错，
 * 用户看到的是"我建的团队召集不了"，而现场早就不在了。**表达不出来的当场拒**
 * （与 `exec/backends/windows-acl.ts` 拒绝额外可写根同一条规矩：不许假装表达了）。
 */
import { describe, expect, it } from 'vitest';

import { parseTeamConfig } from '@/parse';
import { serializeTeamConfig } from '@/serialize';
import { TeamError, type TeamConfig } from '@/types';

function caught(run: () => unknown): TeamError {
  try {
    run();
  } catch (error) {
    if (error instanceof TeamError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 TeamError，但调用正常返回了——写出一份召集不了的配置正是本文件要防的事');
}

/** 往返：写出去再读回来，与原来的那一份逐字段相等（团章按解析那一侧的口径取 trim）。 */
function roundTrip(config: TeamConfig): TeamConfig {
  return parseTeamConfig(serializeTeamConfig(config), config.name);
}

const FULL: TeamConfig = {
  name: 'review-team',
  description: '变更评审团',
  charter: '把一次变更评审到可以合并。\n\n达成标准：\n\n1. 每条意见都有处置\n2. 结论写在文件里',
  leader: 'tech-lead',
  members: [
    { name: '前端', expert: 'frontend-expert' },
    { name: '后端', expert: 'backend-expert', writable: true },
  ],
  skills: ['review-checklist', 'deploy'],
  workflows: ['pr-review'],
};

const MINIMAL: TeamConfig = {
  name: 'duo',
  description: '两个人',
  charter: '把事情做完。',
  leader: 'planner',
  members: [{ name: '干活的', expert: 'implementer' }],
};

/**
 * 展示面（`topos-expert-market` 第 7 步）：团队自己那六栏 + 每位成员那三栏。
 * **往返必须带得住它们**——写得出去、读不回来的字段，其现象是用户建了一支带头像
 * 带人名的队伍，下次打开只剩一串标识，而没有任何地方会报错。
 */
const DISPLAY: TeamConfig = {
  ...FULL,
  displayName: '评审小组',
  displayDescription: '帮你把一次变更看一遍',
  avatar: 'avatars/team.svg',
  tags: ['评审', '代码 质量'],
  quickPrompts: ['帮我评审这次变更', '看看有没有阻断项'],
  category: 'engineering',
  members: [
    { name: '前端', expert: 'frontend-expert', displayName: '像素君', profession: 'UI工程师' },
    {
      name: '后端',
      expert: 'backend-expert',
      writable: true,
      displayName: '老服',
      avatar: 'avatars/backend.svg',
    },
  ],
};

describe('TeamConfig 的序列化', () => {
  it('写全字段的团队，读回来逐字段相等', () => {
    expect(roundTrip(FULL)).toEqual(FULL);
  });

  it('带展示面的团队，团队那六栏与每位成员的人名 / 职业 / 头像全都读得回来', () => {
    expect(roundTrip(DISPLAY)).toEqual(DISPLAY);
  });

  it('展示面缺席时往返里不许长出来——它们各自的回退只在 display.ts 一处', () => {
    const back = roundTrip(MINIMAL);

    for (const key of [
      'displayName',
      'displayDescription',
      'avatar',
      'tags',
      'quickPrompts',
      'category',
    ]) {
      expect(Object.hasOwn(back, key), key).toBe(false);
    }
    for (const key of ['displayName', 'profession', 'avatar']) {
      expect(Object.hasOwn(back.members[0] as object, key), key).toBe(false);
    }
  });

  it('没有 skills / workflows / 可写成员时，读回来也没有——缺省不许在往返里长出来', () => {
    const back = roundTrip(MINIMAL);

    expect(back).toEqual(MINIMAL);
    // 「没写」与「写了空表」不是一回事（`nameList` 的口径），键本身不能凭空出现。
    expect(Object.hasOwn(back, 'skills')).toBe(false);
    expect(Object.hasOwn(back, 'workflows')).toBe(false);
    expect(Object.hasOwn(back.members[0] ?? {}, 'writable')).toBe(false);
  });

  /**
   * **逐字节往返**：一份写在盘上的 `TEAM.md` 解析出来再写回去，与原文一个字节都不差。
   *
   * 逐字段相等（上面那两条）漏得掉一整类：字段读得回来，而写出去的那份与用户手里的
   * 那份不同形——键的顺序换了、分隔符换了、多了一个空行。现象是用户改了一个字段，
   * git 上却多出十行 diff，而没有任何一处会报错。
   *
   * 这条同时钉住「解析与序列化共用一份常量」（`grammar.ts` 的文件头）真的成立：
   * 分隔符或键名在任何一侧漂一个字，这一条当场红。
   */
  it('一份写全展示面的 TEAM.md 原文，解析再写回去逐字节相同', () => {
    const text = [
      '---',
      'name: review-team',
      'description: 变更评审团',
      'leader: tech-lead',
      'skills: review-checklist, deploy',
      'workflows: pr-review',
      'displayName: 评审小组',
      'displayDescription: 帮你把一次变更看一遍',
      'avatar: avatars/team.svg',
      'tags: 评审, 代码 质量',
      'quickPrompts: 帮我评审这次变更, 看看有没有阻断项',
      'category: engineering',
      '---',
      '',
      '## 团章',
      '',
      '把一次变更评审到可以合并。',
      '',
      '## 成员',
      '',
      '- 前端: frontend-expert [人名: 像素君] [职业: UI工程师]',
      '- 后端: backend-expert [可写]',
      '',
    ].join('\n');

    expect(serializeTeamConfig(parseTeamConfig(text, 'review-team'))).toBe(text);
  });

  /**
   * **不带这一格的旧 `TEAM.md` 一个字节都不变。** 仓里已有几份内置的就是这个形状，
   * 缺席落成空表再写回去，git 上会凭空多出一行 `quickPrompts: `，而解析那一侧
   * 当场拒它（「声明了却没给值」）——写得出去、读不回来。
   */
  it('不带 quickPrompts 的旧原文，写回去也不长出这一行', () => {
    const text = [
      '---',
      'name: duo',
      'description: 两个人',
      'leader: planner',
      '---',
      '',
      '## 团章',
      '',
      '把事情做完。',
      '',
      '## 成员',
      '',
      '- 干活的: implementer',
      '',
    ].join('\n');

    expect(serializeTeamConfig(parseTeamConfig(text, 'duo'))).toBe(text);
  });

  it('多行团章保序，空行也在', () => {
    expect(roundTrip(FULL).charter).toBe(FULL.charter);
  });

  it('团章首尾的空白按解析那一侧的口径归一，不算往返失败', () => {
    const padded: TeamConfig = { ...MINIMAL, charter: '\n\n  把事情做完。  \n\n' };

    expect(roundTrip(padded).charter).toBe('把事情做完。');
  });
});

describe('表达不出来的当场拒，不写一份召集不了的配置', () => {
  it('团章里带 ## 标题——它与一个新章节在词法上是同一件事', () => {
    const error = caught(() =>
      serializeTeamConfig({ ...MINIMAL, charter: '目标如下。\n\n## 达成标准\n\n1. 做完' }),
    );

    expect(error.code).toBe('team-invalid');
    expect(error.message).toContain('##');
  });

  it('成员名里带冒号或方括号——那正是成员行的分隔符与标记', () => {
    for (const bad of ['前端: 甲', '前端[主]']) {
      expect(
        caught(() => serializeTeamConfig({ ...MINIMAL, members: [{ name: bad, expert: 'x' }] }))
          .code,
      ).toBe('team-invalid');
    }
  });

  it('专家名 / 技能名里带路径分隔符——按名取配置会变成按路径读任意文件', () => {
    expect(
      caught(() =>
        serializeTeamConfig({ ...MINIMAL, members: [{ name: '甲', expert: '../../etc' }] }),
      ).code,
    ).toBe('team-invalid');
    expect(caught(() => serializeTeamConfig({ ...MINIMAL, skills: ['../x'] })).code).toBe(
      'team-invalid',
    );
  });

  it('一个成员都没有、团章为空、描述为空——解析那一侧会拒的，这一侧先拒', () => {
    expect(caught(() => serializeTeamConfig({ ...MINIMAL, members: [] })).code).toBe(
      'team-invalid',
    );
    expect(caught(() => serializeTeamConfig({ ...MINIMAL, charter: '  \n ' })).code).toBe(
      'team-invalid',
    );
    expect(caught(() => serializeTeamConfig({ ...MINIMAL, description: '' })).code).toBe(
      'team-invalid',
    );
  });

  it('团章里出现与章节同名的标题——无论几级，解析那一侧都读不回来', () => {
    // `### 成员` 不会被当成章节（只认二级），于是解析那一侧只能把它报成级别写错；
    // 写出去等于造一份必然召集不了的配置。
    for (const bad of ['### 成员', '# 团章', '## 团章']) {
      expect(
        caught(() => serializeTeamConfig({ ...MINIMAL, charter: `目标。\n\n${bad}\n\n正文` })).code,
        bad,
      ).toBe('team-invalid');
    }
  });

  it('与章节同名时不再教模型"改用三级标题"——它照做只会得到一份嵌套的怪文件', () => {
    // 模型最常见的写法就是把 `## 团章` 连标题一起塞进 charter；此时正确的下一步是
    // **把这一行删掉**（标题由序列化自己写），不是把它降一级。
    const error = caught(() => serializeTeamConfig({ ...MINIMAL, charter: '## 团章\n\n目标。' }));

    expect(error.message).not.toContain('三级');
  });

  it('普通的三级标题照常写得出去，也读得回来', () => {
    const config: TeamConfig = { ...MINIMAL, charter: '### 目标\n\n把事做完' };

    expect(roundTrip(config).charter).toBe(config.charter);
  });

  it('quickPrompts 里有一句带逗号——逗号是这张表的分隔符，写出去会被劈成两条', () => {
    expect(
      caught(() => serializeTeamConfig({ ...MINIMAL, quickPrompts: ['帮我评审, 顺便看看阻断项'] }))
        .code,
    ).toBe('team-invalid');
  });

  it('描述里带换行——frontmatter 是一行一个键，换行会把它劈成两个键', () => {
    expect(
      caught(() => serializeTeamConfig({ ...MINIMAL, description: '两个人\nleader: 我' })).code,
    ).toBe('team-invalid');
  });
});
