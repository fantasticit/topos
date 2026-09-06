/**
 * 专家包清单的解析（`topos-expert-market` D3.5 ②，顺序表第 4 步）。
 *
 * 本文件钉的是**一条判据**，而它在第一版设计里写错过：
 *
 * > `agentName` / `teamInfo.leadAgent` / `teamInfo.memberAgents[]` 三处点到的名字
 * > 就是全集；`agents` 字段只用来定位文件，**不参与「装不装」**。
 *
 * 因此这里的用例分两组：**名册那一组**（谁是主 agent、谁是 subagent、没点到的怎么办）
 * 与**定位那一组**（`agents` 的三种实物形态各自怎么算出目录）。两组不能合成一组——
 * 合起来测就看不出"目录里有一份草稿"和"清单点了名"哪一个才是判据。
 */
import { describe, expect, it } from 'vitest';

import {
  EXPERT_PACKAGE_KEYS,
  agentFileOf,
  parseExpertPackage,
  rosterOf,
  skillNameOf,
} from '@/expert/package';
import { ExpertError } from '@/expert/types';

const SOURCE = '/plugins/ui-designer/expert.json';

/** 与 `third/experts/ui-designer` 同形：单专家，`agents` 是数组。 */
function agentPackage(extra: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name: 'ui-designer',
    version: '1.0.1',
    description: '界面设计专家',
    expertType: 'agent',
    agentName: 'ui-designer',
    agents: ['./agents/ui-designer.md'],
    skills: ['./skills/impeccable', './skills/frontend-dev'],
    ...extra,
  });
}

/** 与 `third/team/product-strategy-team` 同形：`agents` 是**一个目录字符串**。 */
function teamPackage(extra: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name: 'product-strategy-team',
    version: '1.0.0',
    description: '产品战略团队，五位专家覆盖从构思到上线',
    expertType: 'team',
    agentName: 'product-director',
    agents: './agents/',
    teamInfo: {
      leadAgent: 'product-director',
      memberAgents: ['requirement-analyst', 'user-researcher'],
    },
    ...extra,
  });
}

describe('专家包的名册：三处点名就是全集', () => {
  it('单专家包把 agentName 认成主 agent，且一个 subagent 都没有', () => {
    const manifest = parseExpertPackage(SOURCE, agentPackage());

    expect(manifest.kind).toBe('agent');
    expect(manifest.lead).toBe('ui-designer');
    expect(manifest.members).toEqual([]);
  });

  it('专家团把 leadAgent 认成主 agent、memberAgents 认成 subagent', () => {
    const manifest = parseExpertPackage(SOURCE, teamPackage());

    expect(manifest.lead).toBe('product-director');
    expect(manifest.members).toEqual(['requirement-analyst', 'user-researcher']);
    expect(rosterOf(manifest)).toEqual([
      'product-director',
      'requirement-analyst',
      'user-researcher',
    ]);
  });

  it('目录里有草稿而清单没点名时，名册里一个字都没有它', () => {
    /*
     * **这条是第 4 步的整个要点**：`agents` 里多列一份、目录里多躺一份，都不算数。
     * 默认装上的话，作者放一份草稿就多出一个模型看得见的执行者，而他没有声明过。
     */
    const manifest = parseExpertPackage(
      SOURCE,
      agentPackage({ agents: ['./agents/ui-designer.md', './agents/draft-helper.md'] }),
    );

    expect(rosterOf(manifest)).toEqual(['ui-designer']);
    expect(rosterOf(manifest)).not.toContain('draft-helper');
  });

  it('专家团里 agentName 与 leadAgent 说的不是同一个人时当场抛', () => {
    // 「召唤这个包会变成谁」必须只有一个答案。挑一边赢就是把裁决写进代码里。
    expect(() =>
      parseExpertPackage(SOURCE, teamPackage({ agentName: 'someone-else' })),
    ).toThrowError(ExpertError);
  });

  it('主 agent 又出现在 memberAgents 里时当场抛', () => {
    expect(() =>
      parseExpertPackage(
        SOURCE,
        teamPackage({
          teamInfo: { leadAgent: 'product-director', memberAgents: ['product-director'] },
        }),
      ),
    ).toThrowError(ExpertError);
  });

  it('单专家包却带着 teamInfo 时当场抛', () => {
    // 声明成一位专家、却从 teamInfo 里夹带出一队执行者，是"卡片上说的与实际不是
    // 同一件事"的那一类。
    expect(() =>
      parseExpertPackage(
        SOURCE,
        agentPackage({ teamInfo: { leadAgent: 'ui-designer', memberAgents: ['x'] } }),
      ),
    ).toThrowError(ExpertError);
  });

  it('名字含路径分隔符时当场抛', () => {
    expect(() =>
      parseExpertPackage(
        SOURCE,
        teamPackage({
          teamInfo: { leadAgent: 'product-director', memberAgents: ['../../etc/passwd'] },
        }),
      ),
    ).toThrowError(ExpertError);
  });
});

describe('专家包的定位：agents 三种实物形态都要算得出目录', () => {
  it('数组形态（third/experts/ui-designer）算出 agents 目录', () => {
    const manifest = parseExpertPackage(SOURCE, agentPackage());

    expect(manifest.agentsDir).toBe('agents');
    expect(agentFileOf(manifest, 'ui-designer')).toBe('agents/ui-designer.md');
  });

  it('目录字符串形态（third/team/product-strategy-team）算出同一个目录', () => {
    const manifest = parseExpertPackage(SOURCE, teamPackage());

    expect(manifest.agentsDir).toBe('agents');
    expect(agentFileOf(manifest, 'product-director')).toBe('agents/product-director.md');
  });

  it('agents 字段缺席（third/team/software-company）时落到缺省目录', () => {
    const manifest = parseExpertPackage(SOURCE, teamPackage({ agents: undefined }));

    expect(manifest.agentsDir).toBe('agents');
    expect(agentFileOf(manifest, 'user-researcher')).toBe('agents/user-researcher.md');
  });

  it('数组里的条目落在两个不同目录时当场抛', () => {
    // 「按名取定义」要有唯一一个去处。两个目录就有两个答案，而取到哪一份会由
    // 数组顺序决定——那不是任何人做过的决定。
    expect(() =>
      parseExpertPackage(SOURCE, agentPackage({ agents: ['./agents/a.md', './extra/b.md'] })),
    ).toThrowError(ExpertError);
  });

  it('agents 指向包外时当场抛', () => {
    expect(() => parseExpertPackage(SOURCE, agentPackage({ agents: '../../etc' }))).toThrowError(
      ExpertError,
    );
  });
});

describe('专家包自带的技能：声明是唯一判据', () => {
  it('声明过的技能目录被算成技能名，未声明的目录一个都不进来', () => {
    const manifest = parseExpertPackage(SOURCE, agentPackage());

    expect(manifest.skillDirs).toEqual(['skills/impeccable', 'skills/frontend-dev']);
    expect(manifest.skillDirs.map(skillNameOf)).toEqual(['impeccable', 'frontend-dev']);
  });

  it('skills 字段缺席时一个自带技能都没有（product-strategy-team 的实物形态）', () => {
    // 那个包磁盘上真有 `skills/product-playbook/`，而清单里没有 `skills` 字段。
    // 按「声明是唯一判据」它一个都不装。
    const manifest = parseExpertPackage(SOURCE, teamPackage());

    expect(manifest.skillDirs).toEqual([]);
  });

  it('两个声明的技能目录同名时当场抛', () => {
    expect(() =>
      parseExpertPackage(SOURCE, agentPackage({ skills: ['./skills/xlsx', './other/xlsx'] })),
    ).toThrowError(ExpertError);
  });
});

describe('专家包清单的闭集', () => {
  it('别家生态的 commands / hooks 声明当场抛，不是"认得但不消费"', () => {
    // 与 agent 定义里 `tools:` / `mode:` 一条：让一份清单看起来声明得了命令与钩子
    // 而实际一条都不生效，是所有静默里最贵的一种。
    expect(() =>
      parseExpertPackage(SOURCE, agentPackage({ commands: ['./commands'] })),
    ).toThrowError(ExpertError);
    expect(() => parseExpertPackage(SOURCE, agentPackage({ hooks: ['./hooks'] }))).toThrowError(
      ExpertError,
    );
  });

  it('目录卡要摆的那七栏全产出，defaultInitPrompt 仍然不产出', () => {
    /*
     * **产出面放宽过两次，两次的理由都要写下来。**
     *
     * 第一次（第 7 步）：原裁决是「展示面一个都不产出，真相源是 `ExpertConfig`
     * 那七栏」——那句话对**单专家**成立（每位成员都有一份 `ExpertConfig`），
     * 对**专家团不成立**：一个团队没有 `ExpertConfig`，它的人名、职业、团名此前住在
     * `TEAM.md` 里，而 `TEAM.md` 已经退役。
     *
     * 第二次（第 9 步的前置，`tasks.md` 已知口子 ⑦）：`profession` 与 `quickPrompts`
     * 曾以「那是目录页才有的位置」为由留在闸集里不产出。**目录页现在就是要做的那件
     * 事**，而它们今天没有任何一处代码读得到——一份清单里躺着「像素君 / UI设计师 /
     * 试试这样问我」，而卡片上一个字都摆不出来。
     *
     * 第三次（本轮）：**`avatar` 也产出了**。它此前不产出的理由是「指向一个没进仓的
     * png（`packages/topos-experts/assets` 下零个图片文件）」——**那句话已经是假的**，
     * 盘上有 41 张。而"取不到"正是因为没有任何一处代码读得到这一栏，理由与现象互为
     * 因果。产出的是**相对包根的那条路径**（越界当场抛，见 `package-avatar.test.ts`），
     * 不是字节：本层收的是一份文本，不认识文件系统。
     *
     * **仍然不产出的那一个**：`defaultInitPrompt` 在实物里逐字等于 `quickPrompts[0]`，
     * 收下它就是同一句话的第二个真相源。
     */
    const manifest = parseExpertPackage(
      SOURCE,
      agentPackage({
        avatar: 'avatars/expert.png',
        quickPrompts: [{ zh: '帮我设计' }],
        defaultInitPrompt: { zh: '帮我设计一张卡片' },
        profession: { zh: 'UI设计师' },
        displayName: { zh: '像素君' },
        displayDescription: { zh: '把想法画成界面' },
        categoryId: '01-ProductDesign',
        tags: [{ zh: 'UI设计' }],
      }),
    );

    expect(Object.keys(manifest).sort()).toEqual([
      'agentsDir',
      'avatar',
      'category',
      'description',
      'displayDescription',
      'displayName',
      'id',
      'kind',
      'lead',
      'mcpServices',
      'members',
      'people',
      'profession',
      'quickPrompts',
      'skillDirs',
      'source',
      'tags',
    ]);
    expect(manifest.profession).toBe('UI设计师');
    expect(manifest.quickPrompts).toEqual(['帮我设计']);
    expect(manifest.avatar).toBe('avatars/expert.png');
    expect(manifest).not.toHaveProperty('defaultInitPrompt');
  });

  it('包级展示面按 { en, zh } 降级读出来，中文优先', () => {
    const manifest = parseExpertPackage(
      SOURCE,
      teamPackage({
        displayName: { en: 'Product Strategy Team', zh: '产品战略团队' },
        displayDescription: { en: 'Five specialists', zh: '五位专家' },
        categoryId: '01-ProductDesign',
        tags: [{ zh: '需求澄清' }, { zh: '竞品与用户' }],
      }),
    );

    expect(manifest.description).toBe('产品战略团队，五位专家覆盖从构思到上线');
    expect(manifest.displayName).toBe('产品战略团队');
    expect(manifest.displayDescription).toBe('五位专家');
    expect(manifest.category).toBe('01-ProductDesign');
    expect(manifest.tags).toEqual(['需求澄清', '竞品与用户']);
  });

  it('members[] 里那几位的人名与职业按 agent 名索引读得出来', () => {
    /*
     * 这是 `TEAM.md` 的 `[人名: 析客] [职业: 需求分析师]` 在新形态里的落点。
     * **不产出 `role`**：谁是主理人、谁是成员由三处点名回答，`members[].role`
     * 在这里再答一遍就是第二个真相源。
     *
     * `avatar` 与包级那一栏同一轮放宽（理由在上面那条用例里），因此这里的形状是
     * 三栏而不是两栏。
     */
    const manifest = parseExpertPackage(
      SOURCE,
      teamPackage({
        members: [
          {
            id: 'product-director',
            name: { en: 'Fang', zh: '方向明' },
            profession: { en: 'Product Helmsman', zh: '产品舵手' },
            avatar: 'avatars/team-lead.png',
            role: 'lead',
          },
          {
            id: 'requirement-analyst',
            name: { zh: '析客' },
            profession: { zh: '需求分析师' },
            role: 'member',
          },
        ],
      }),
    );

    expect(manifest.people.get('product-director')).toEqual({
      displayName: '方向明',
      profession: '产品舵手',
      avatar: 'avatars/team-lead.png',
    });
    expect(manifest.people.get('requirement-analyst')).toEqual({
      displayName: '析客',
      profession: '需求分析师',
    });
    // 清单没提的那位：没有这一行，而不是一行空值——「没写」与「写了个空的」不同。
    expect(manifest.people.has('user-researcher')).toBe(false);
  });

  it('members[] 缺席时 people 是空表，不是 undefined', () => {
    // `software-company` 之外的实物形态。空表让调用方少一条 `?.`，而那条 `?.`
    // 迟早有一处忘了写。
    const manifest = parseExpertPackage(SOURCE, agentPackage());

    expect(manifest.people.size).toBe(0);
  });

  it('description 缺席时字段也缺席——不是空串，也不是整个包读不出来', () => {
    /*
     * **这一条是被一个实测的回归逼出来的。** 先做成必填，`topos-host` 的
     * `expert-package-wire.test.ts` 那份没写 description 的第三方包 fixture 当场整个
     * 进 `rejected`——它带来的专家与技能一个都不装，而现象只是"这个专家没了"。
     * 为一个有明确回退的字段付这个代价不值得：团队那一侧回退到主理人的 description
     * （`teamFromExpertPackage`，只此一处）。
     */
    const manifest = parseExpertPackage(SOURCE, agentPackage({ description: undefined }));

    expect(manifest).not.toHaveProperty('description');
  });

  it('members 不是数组、或某一项不是对象时当场抛', () => {
    expect(() => parseExpertPackage(SOURCE, teamPackage({ members: 'nobody' }))).toThrowError(
      ExpertError,
    );
    expect(() => parseExpertPackage(SOURCE, teamPackage({ members: ['x'] }))).toThrowError(
      ExpertError,
    );
  });

  it('members[] 里同一个 id 出现两次时当场抛', () => {
    // 「这一位叫什么」不能有两个答案，而取到哪一份会由数组顺序决定。
    expect(() =>
      parseExpertPackage(
        SOURCE,
        teamPackage({
          members: [
            { id: 'requirement-analyst', name: { zh: '析客' } },
            { id: 'requirement-analyst', name: { zh: '别人' } },
          ],
        }),
      ),
    ).toThrowError(ExpertError);
  });

  it('闭集逐字钉住：加一个键必须是一次显式改动', () => {
    expect([...EXPERT_PACKAGE_KEYS]).toEqual([
      'name',
      'version',
      'description',
      'expertType',
      'agentName',
      'agents',
      'skills',
      'teamInfo',
      'mcpServices',
      'members',
      'displayName',
      'profession',
      'displayDescription',
      'avatar',
      'category',
      'categoryId',
      'defaultInitPrompt',
      'tags',
      'quickPrompts',
      'author',
      'homepage',
      'license',
      'keywords',
      'repository',
    ]);
  });

  it('expertType 缺失时当场抛', () => {
    expect(() => parseExpertPackage(SOURCE, agentPackage({ expertType: undefined }))).toThrowError(
      ExpertError,
    );
  });

  it('teamInfo 里出现不认识的键时当场抛', () => {
    expect(() =>
      parseExpertPackage(
        SOURCE,
        teamPackage({
          teamInfo: { leadAgent: 'product-director', memberAgents: [], orchestrator: 'x' },
        }),
      ),
    ).toThrowError(ExpertError);
  });
});
