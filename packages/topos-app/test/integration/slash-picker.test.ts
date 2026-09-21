/**
 * `/` 唤起清单：针从草稿抽出，技能 / 专家同一套过滤，键盘步进夹在两端。
 */
import { describe, expect, it } from 'vitest';

import { type LaunchpadAsset } from '@/features/skill-catalog/model/launchpad-asset.js';
import {
  revealDelta,
  slashAtLineStart,
  slashNeedle,
  slashPicks,
  stepActive,
} from '@/features/skill-catalog/model/slash-picker.js';
import type { SummonCard } from '@/features/skill-catalog/model/summon-catalog.js';

const skills: readonly LaunchpadAsset[] = [
  { kind: 'skill', id: 'research', workspaceId: 'w1', summary: '调研' },
  { kind: 'skill', id: 'drafting', workspaceId: 'w2', summary: '写稿' },
];
const experts: readonly LaunchpadAsset[] = [
  { kind: 'expert', id: 'reviewer', workspaceId: 'w1', summary: '审阅' },
];

describe('斜杠针', () => {
  it('针是词首那个 / 后面的一段，一见空白就收', () => {
    expect(slashNeedle('hello')).toBeUndefined();
    expect(slashNeedle('/')).toBe('');
    expect(slashNeedle('/re')).toBe('re');
    expect(slashNeedle('/research more')).toBeUndefined();
  });

  /**
   * **正文后面敲 `/` 同样要唤得起清单。**
   *
   * 实测的坏形态：输入框里已经有字（"adsds "），再敲 `/`，清单一动不动——判据是
   * `draft.startsWith('/')`，于是 `/` 只在整条草稿的开头才算数。而**同一个输入框里的
   * `@` 从来就支持词中触发**（`(?:^|\s)@$`），两个触发字符在同一格里行为不一样，
   * 用户只会以为技能与专家这条路坏了。
   */
  it('正文后面的 / 照样起针', () => {
    expect(slashNeedle('adsds /')).toBe('');
    expect(slashNeedle('adsds /re')).toBe('re');
    expect(slashNeedle('第一行\n/re')).toBe('re');
  });

  /**
   * **词中间的斜杠不算**：路径与网址里全是它，`a/b` 与 `http://x` 每敲一下都弹一次
   * 清单的话，这一格就没法用了。判据是 `/` 前面必须是行首或空白——与 `@` 那一档同一条。
   */
  it('贴着字的斜杠不起针：路径与网址不许弹清单', () => {
    expect(slashNeedle('src/main')).toBeUndefined();
    expect(slashNeedle('http://127.0.0.1')).toBeUndefined();
  });
});

/**
 * **命令只有在整条消息开头那一次才拦得下来。**
 *
 * `resolveSlash` 先 `trim()` 再要求整行以 `/` 开头，因此 `adsds /deploy` 是一句普通
 * 消息，会原样发给模型。清单里仍然列出命令的话，用户选中它 → `setText('/deploy ')`
 * 把整条草稿换掉——他前面写的字没了，而屏幕上没有一处说明为什么。
 */
describe('这一次的 / 在不在行首', () => {
  it('整条草稿就是一个 /xxx 时才算行首', () => {
    expect(slashAtLineStart('/')).toBe(true);
    expect(slashAtLineStart('/deploy')).toBe(true);
    expect(slashAtLineStart('adsds /deploy')).toBe(false);
    // 已经在写参数了：这时命令由提交那一下认，不再由清单认。
    expect(slashAtLineStart('/deploy prod')).toBe(false);
    expect(slashAtLineStart('hello')).toBe(false);
  });
});

describe('斜杠清单', () => {
  it('空针下列出技能和专家，不含桌面端没有实现的斜杠命令', () => {
    const picks = slashPicks({ skills, experts, needle: '' });
    expect(picks.filter((item) => item.kind === 'skill').map((item) => item.id)).toEqual([
      'research',
      'drafting',
    ]);
    expect(picks.filter((item) => item.kind === 'expert').map((item) => item.id)).toEqual([
      'reviewer',
    ]);
    expect(picks.some((item) => item.id === 'help')).toBe(false);
    expect(picks[0]?.kind).toBe('skill');
  });

  it('按标识或摘要过滤，技能和专家都能命中', () => {
    expect(slashPicks({ skills, experts, needle: 'rev' }).map((item) => item.id)).toEqual([
      'reviewer',
    ]);
    expect(slashPicks({ skills, experts, needle: '写' }).map((item) => item.id)).toEqual([
      'drafting',
    ]);
  });

  /**
   * **一行专家写的是「人名 · 职业」，不是文件名。**
   *
   * 后台每一条专家都带着这两栏（`expert.list` 走 `expertDisplayOf`），而这份清单
   * 此前写的是 `asset.id`——屏幕上是一排 `engineer`、`product-director`，那两栏
   * 一个字都没上屏，且没有任何一处会报错。
   */
  it('专家写「人名 · 职业」，标识仍留在 id 上', () => {
    const picks = slashPicks({
      skills: [],
      experts: [
        {
          kind: 'expert',
          id: 'engineer',
          workspaceId: 'w1',
          summary: '按定好的方案把改动写出来',
          displayName: '寇豆码',
          profession: '开发工程师',
        },
      ],
      needle: '',
    });

    expect(picks[0]?.title).toBe('寇豆码 · 开发工程师');
    // 标识不能跟着换：选中时要拿它去插 mention / 派活。
    expect(picks[0]?.id).toBe('engineer');
  });

  /** 技能没有那两栏，它这一档一个字没变。 */
  it('没有展示面那两栏的照旧写标识', () => {
    const picks = slashPicks({ skills, experts: [], needle: '' });

    expect(picks.map((item) => item.title)).toEqual(['research', 'drafting']);
  });
});

/**
 * 团队这一分区**与上面两类语义不同**：技能与专家被选中时插一段 `@skill{x}` 文本，
 * 团队被选中时发一次 `team.select`。因此消费端必须分得清它是哪一类——`kind` 就是
 * 那条分界线，这几条钉的正是它。
 */
describe('斜杠清单里的团队', () => {
  const teams = [
    { id: 'review', builtin: false },
    { id: 'research-brief', builtin: true },
  ];

  /** 一张召唤得动的专家团卡：这几条只用得上标识与团名两栏。 */
  function summonTeam(id: string, displayName: string): SummonCard {
    return {
      kind: 'team',
      id,
      lead: 'lead',
      members: [],
      skills: [],
      source: 'package',
      displayName,
    };
  }

  it('工作区自己登记的与包自带的都列得出来，且都标着 team', () => {
    const picks = slashPicks({ skills, experts, teams, needle: '' });
    const listed = picks.filter((item) => item.kind === 'team');
    expect(listed.map((item) => item.id)).toEqual(['review', 'research-brief']);
  });

  it('排在技能与专家之后——清单的显示顺序与键盘步进的下标必须是同一个顺序', () => {
    const picks = slashPicks({ skills, experts, teams, needle: '' });
    const kinds = picks.map((item) => item.kind);
    expect(kinds).toEqual(['skill', 'skill', 'expert', 'team', 'team']);
  });

  it('包自带的那几个带着一句说明，工作区自己登记的不带——清单里要分得出来', () => {
    const picks = slashPicks({ skills, experts, teams, needle: '' });
    const own = picks.find((item) => item.id === 'review');
    const packaged = picks.find((item) => item.id === 'research-brief');
    expect(own?.summary).toBe('');
    expect(packaged?.summary).not.toBe('');
  });

  it('按针过滤，和技能专家同一套', () => {
    const picks = slashPicks({ skills, experts, teams, needle: 'brief' });
    expect(picks.map((item) => item.id)).toEqual(['research-brief']);
  });

  it('一个团队都没有时这一分区整个不出现，不摆一行空的', () => {
    const picks = slashPicks({ skills, experts, teams: [], needle: '' });
    expect(picks.some((item) => item.kind === 'team')).toBe(false);
  });

  /**
   * **团队也写自己声明的名字**：后台报得出团名与一句介绍（`team.list` 的 `displays`），
   * 而这一档此前恒写目录名、副标题恒写「内置」——三行团队的副标题一模一样。
   */
  it('写团名与那一句介绍，标识仍留在 id 上', () => {
    const picks = slashPicks({
      skills: [],
      experts: [],
      teams: [
        {
          id: 'review',
          builtin: false,
          displayName: '评审团',
          description: '把变更评审到可以合并',
        },
      ],
      needle: '',
    });

    expect(picks[0]?.title).toBe('评审团');
    expect(picks[0]?.summary).toBe('把变更评审到可以合并');
    expect(picks[0]?.id).toBe('review');
  });

  it('没有介绍时才退到「内置」这个出处标记', () => {
    const picks = slashPicks({
      skills: [],
      experts: [],
      teams: [
        { id: 'a', builtin: true, displayName: '甲队' },
        { id: 'b', builtin: false, displayName: '乙队' },
      ],
      needle: '',
    });

    expect(picks.map((item) => item.summary)).toEqual(['内置', '']);
  });

  /**
   * **同一个团队不列两遍。**
   *
   * `team.list` 的「包自带」那一半与 `summon.list` 的专家团是同一批东西——预制团队
   * 只剩专家包一种表示，两条 RPC 各读了它一次。屏幕上因此出现两行：召唤那一行写着
   * 中文团名加一句介绍，团队那一行写着目录名加一句「内置」，而两行选中之后做的事
   * 一模一样。留说得清楚的那一份。
   */
  it('已经在召唤清单里的包自带团队不再重复列一遍', () => {
    const picks = slashPicks({
      skills: [],
      experts: [],
      teams: [
        { id: 'gpt-researcher-team', builtin: true },
        { id: 'review', builtin: false, displayName: '评审团' },
      ],
      summonTeams: [summonTeam('gpt-researcher-team', '深度研究团队')],
      needle: '',
    });

    // 召唤那一档留着，团队那一档只剩工作区自己写的那个。
    expect(picks.filter((item) => item.kind === 'summon-team').map((item) => item.id)).toEqual([
      'gpt-researcher-team',
    ]);
    expect(picks.filter((item) => item.kind === 'team').map((item) => item.id)).toEqual(['review']);
  });

  /**
   * **工作区自己写的团队撞上同名的包时照列。**
   *
   * 装配那一刻盖在包上面的正是工作区那一份（`overlayTeams`）。按名字一律去重的话，
   * 屏幕上只剩包那一份的名字与介绍，而真正被装进这一轮的是另一个团队——一次
   * 不会报错的张冠李戴。
   */
  it('工作区自己写的团队不因为撞名而消失', () => {
    const picks = slashPicks({
      skills: [],
      experts: [],
      teams: [{ id: 'review', builtin: false, displayName: '我的评审团' }],
      summonTeams: [summonTeam('review', '包里那个评审团')],
      needle: '',
    });

    expect(picks.filter((item) => item.kind === 'team').map((item) => item.title)).toEqual([
      '我的评审团',
    ]);
  });
});

describe('键盘步进', () => {
  it('到头不再往外走', () => {
    expect(stepActive(0, 3, -1)).toBe(0);
    expect(stepActive(2, 3, 1)).toBe(2);
    expect(stepActive(1, 3, 1)).toBe(2);
    expect(stepActive(0, 0, 1)).toBe(0);
  });
});

describe('清单把高亮滚进视口', () => {
  it('高亮在视口下方就向下滚', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 90, bottom: 130 })).toBe(30);
  });

  it('高亮在视口上方就向上滚', () => {
    expect(revealDelta({ top: 50, bottom: 150 }, { top: 10, bottom: 40 })).toBe(-40);
  });

  it('已经露着就不滚', () => {
    expect(revealDelta({ top: 0, bottom: 100 }, { top: 20, bottom: 50 })).toBe(0);
  });
});

/**
 * **自建 Agent 不许在同一列里出现两行。**
 *
 * `agent.save` 落盘时写两份：一份 `<ws>/agents/<id>.json` 的档案，一份
 * `<ws>/experts/<专家名>.json` 的配置卡（`agent-rpc.ts` 同一次请求里的两次写）。
 * 前者进召唤那一档（`summonableExperts` 的 `agentProfileListingOf`），后者进
 * 「专家配置卡」那一档（`expert.list` 扫的就是那个目录）——于是**同一位在同一列
 * 出现两行**，而两行的标题在新建那条路上逐字相同（`AgentEditor` 的
 * `expert: initial?.expert ?? id`）。这违反的是
 * `rules/ux-design-principles.md` §4.1「同一份内容同一时刻只出现一次」。
 *
 * 判据与团队那一档同一条：**只滤掉真正重复的那一半**，而不是按名字一律去重。
 */
describe('自建 Agent 在斜杠清单里只出现一次', () => {
  /** 一张自建 Agent 的召唤卡：`workspaceId` 在场就是"它住在这个工作区"。 */
  function ownAgent(id: string, expert: string): SummonCard {
    return {
      kind: 'expert',
      id,
      lead: expert,
      members: [],
      skills: [],
      source: 'package',
      workspaceId: 'w1',
      displayName: id,
    };
  }

  /** 随仓 / 随插件那一路：没有 `workspaceId`。 */
  function packagedExpert(id: string, lead: string): SummonCard {
    return { kind: 'expert', id, lead, members: [], skills: [], source: 'package' };
  }

  it('召唤那一档留着，连带写出来的专家配置卡那一行不再重复列一遍', () => {
    const picks = slashPicks({
      skills: [],
      experts: [{ kind: 'expert', id: '评审员', workspaceId: 'w1', summary: '变更复核' }],
      summonExperts: [ownAgent('评审员', '评审员')],
      needle: '',
    });

    expect(picks.filter((item) => item.kind === 'summon-expert').map((item) => item.id)).toEqual([
      '评审员',
    ]);
    expect(picks.filter((item) => item.kind === 'expert')).toHaveLength(0);
  });

  /**
   * **滤的是专家名那一条，不是档案标识那一条。** 两者可以不同名（档案上
   * `id` 与 `expert` 是两格），而落盘那份配置卡按的是 `expert`——
   * 拿 `card.id` 去比对的实现在这条上会当场放过那一行重复。
   */
  it('档案标识与专家名不同名时，滤掉的仍是那份配置卡', () => {
    const picks = slashPicks({
      skills: [],
      experts: [
        { kind: 'expert', id: '后端架构师-expert', workspaceId: 'w1', summary: '后端架构' },
        { kind: 'expert', id: '后端架构师', workspaceId: 'w1', summary: '同名但不是它' },
      ],
      summonExperts: [ownAgent('后端架构师', '后端架构师-expert')],
      needle: '',
    });

    expect(picks.filter((item) => item.kind === 'expert').map((item) => item.id)).toEqual([
      '后端架构师',
    ]);
  });

  /**
   * **随仓那一路的配置卡不因为撞名而消失。**
   *
   * 包里的专家与 `<ws>/experts/*.json` 是两个 id 空间、两种语义（本模块头注释那张表）：
   * 前者被召唤、后者被 `subagent_start` 按名派。没有任何一次落盘会同时产出这两条，
   * 撞上同一个名字是巧合而不是重复——一律滤掉的话，用户手写的那份工具白名单在
   * 屏幕上消失，而没有任何一处说得出为什么。
   */
  it('包里那位专家与同名的专家配置卡照旧各列各的', () => {
    const picks = slashPicks({
      skills: [],
      experts: [{ kind: 'expert', id: 'data-analyst', workspaceId: 'w1', summary: '只读分析' }],
      summonExperts: [packagedExpert('data-analysis', 'data-analyst')],
      needle: '',
    });

    expect(picks.filter((item) => item.kind === 'summon-expert').map((item) => item.id)).toEqual([
      'data-analysis',
    ]);
    expect(picks.filter((item) => item.kind === 'expert').map((item) => item.id)).toEqual([
      'data-analyst',
    ]);
  });
});
