/**
 * 专家团的**展示面**（`topos-expert-market` D1 / 第 7 步）。
 *
 * 第 7 步的判据只有一句：**团队详情的数据里列得出成员的人名与职业**。今天
 * 「## 成员」下写的是 `角色: 专家id`，而那个「角色」（`定位` / `勘察` / `复核`）
 * **已经是职业名了**——缺的是人名与头像。
 *
 * 因此这里钉三件事：
 *
 *  1. 一份**一个字都没改**的 `TEAM.md`（仓里那三个内置团队正是这样）仍然列得出
 *     每一位的人名与职业——回退无痕，不是"（未提供）"。
 *  2. **主理人也在名单里**，并且认得出他是主理人。workbuddy 的 `members[]` 把
 *     lead 与 member 放在同一张表里、用 `role` 区分，本仓的 `leader` 是 frontmatter
 *     上的一个专家名——不把他并进名单，团队详情里最重要的那个人不出现。
 *  3. 同专家的两位成员**不共用人名**。两个人在屏幕上长得一模一样，名单就没用了。
 */
import { describe, expect, it } from 'vitest';

import type { ExpertDisplay } from '@topos/core';

import { parseTeamConfig } from '@/parse';
import { teamDisplayOf } from '@/display';

/** 一份只写了今天那几样的团队配置：展示面一个字段都没有。 */
const BARE = [
  '---',
  'name: review-board',
  'description: 对一份已有产出做多视角把关。',
  'leader: reviewer',
  '---',
  '',
  '## 团章',
  '',
  '把关，不代改。',
  '',
  '## 成员',
  '',
  '- 核查: fact-checker',
  '- 复审: reviewer',
  '',
].join('\n');

function expertsOf(entries: Record<string, Partial<ExpertDisplay>>): Map<string, ExpertDisplay> {
  return new Map(
    Object.entries(entries).map(([name, partial]) => [
      name,
      {
        displayDescription: '',
        displayName: name,
        name,
        profession: name,
        quickPrompts: [],
        tags: [],
        ...partial,
      } as ExpertDisplay,
    ]),
  );
}

describe('团队详情列得出成员', () => {
  it('一个字都没改的 TEAM.md 也列得出每一位的人名与职业', () => {
    const display = teamDisplayOf(parseTeamConfig(BARE, 'review-board'));

    expect(display.members.map((one) => ({ name: one.displayName, job: one.profession }))).toEqual([
      // 主理人排在第一位，且他的职业回退到专家标识（没递专家展示面时）
      { name: 'reviewer', job: 'reviewer' },
      // 成员名今天就是职业名，人名回退到它
      { name: '核查', job: '核查' },
      { name: '复审', job: '复审' },
    ]);
  });

  it('主理人在名单里，且认得出他是主理人', () => {
    const display = teamDisplayOf(parseTeamConfig(BARE, 'review-board'));

    expect(display.members.map((one) => one.role)).toEqual(['leader', 'member', 'member']);
    expect(display.members[0]?.expert).toBe('reviewer');
  });

  it('递了专家展示面时，主理人显示的是那位专家的人名与职业，不是英文标识', () => {
    const display = teamDisplayOf(
      parseTeamConfig(BARE, 'review-board'),
      expertsOf({ reviewer: { displayName: '老审', profession: '审阅员' } }),
    );

    expect(display.members[0]).toMatchObject({
      displayName: '老审',
      profession: '审阅员',
      role: 'leader',
    });
  });

  /**
   * 成员的职业**不跟着专家走**：`定位` 与 `勘察` 可以用同一个专家，而团队详情要说清
   * 「这个人在这个团里干什么」。跟着专家走的话，两位在名单上会写着同一个职业。
   */
  it('成员的职业取成员名，不被专家的职业顶掉；同专家的两位不撞人名', () => {
    const text = BARE.replace('- 核查: fact-checker', '- 初审: reviewer');
    const display = teamDisplayOf(
      parseTeamConfig(text, 'review-board'),
      expertsOf({ reviewer: { displayName: '老审', profession: '审阅员' } }),
    );
    const members = display.members.filter((one) => one.role === 'member');

    expect(members.map((one) => one.profession)).toEqual(['初审', '复审']);
    expect(new Set(members.map((one) => one.displayName)).size).toBe(2);
  });

  /** 头像**跟着专家走**——那与界面上「图标跟着专家走」是同一条：认的是"用谁的本事"。 */
  it('成员没写头像时借专家的，自己写了就用自己的', () => {
    const text = BARE.replace('- 复审: reviewer', '- 复审: reviewer [头像: avatars/laoshen.svg]');
    const display = teamDisplayOf(
      parseTeamConfig(text, 'review-board'),
      expertsOf({
        reviewer: { avatar: 'avatars/reviewer.svg' },
        'fact-checker': { avatar: 'avatars/fc.svg' },
      }),
    );

    expect(display.members.map((one) => one.avatar)).toEqual([
      'avatars/reviewer.svg',
      'avatars/fc.svg',
      'avatars/laoshen.svg',
    ]);
  });
});

describe('团队自己的展示面', () => {
  it('没写 displayDescription 时逐字回退到 description，没写 displayName 时回退到团名', () => {
    const config = parseTeamConfig(BARE, 'review-board');
    const display = teamDisplayOf(config);

    expect(display.displayDescription).toBe(config.description);
    expect(display.displayName).toBe('review-board');
    expect(display.tags).toEqual([]);
    expect(display.avatar).toBeUndefined();
    expect(display.category).toBeUndefined();
  });

  it('写了就用写的那份', () => {
    const text = BARE.replace(
      'leader: reviewer',
      [
        'leader: reviewer',
        'displayName: 把关小组',
        'displayDescription: 帮你把一份稿子过一遍',
        'avatar: avatars/team.svg',
        'tags: 审阅, 核查',
        'category: writing',
      ].join('\n'),
    );
    const display = teamDisplayOf(parseTeamConfig(text, 'review-board'));

    expect(display).toMatchObject({
      avatar: 'avatars/team.svg',
      category: 'writing',
      displayDescription: '帮你把一份稿子过一遍',
      displayName: '把关小组',
      tags: ['审阅', '核查'],
    });
  });

  /**
   * **主理人那一行的三级回退，顺序即裁决**（`display.ts` 的 `leaderRowOf`）。
   *
   * 配置自己写的那两栏最准（专家团包的清单里就有），专家的展示面次之
   * （`TEAM.md` 那一路唯一的来源），标识兜底。倒过来的现象是团队详情最上面那一行
   * 写着专家的通用职业，而清单里明明写着他的人名。
   */
  it('主理人那两栏：配置自己写的盖过专家的，都没有才露出标识', () => {
    const base = parseTeamConfig(BARE, 'review-board');
    const experts = expertsOf({ reviewer: { displayName: '审哥', profession: '复审员' } });

    expect(
      teamDisplayOf({ ...base, leaderDisplayName: '顾全之', leaderProfession: '研究主编' }, experts)
        .members[0],
    ).toMatchObject({ displayName: '顾全之', profession: '研究主编' });
    expect(teamDisplayOf(base, experts).members[0]).toMatchObject({
      displayName: '审哥',
      profession: '复审员',
    });
    expect(teamDisplayOf(base).members[0]).toMatchObject({
      displayName: 'reviewer',
      profession: 'reviewer',
    });
  });
});
