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

  it('展示面那几个键认得，但本层一个都不产出', () => {
    // 「这位专家叫什么、什么头像」的真相源是展示面那七栏（D1，回退链在 display.ts）。
    // 在这里再收一份就是第二个真相源，而两个真相源必然漂移。
    const manifest = parseExpertPackage(
      SOURCE,
      agentPackage({
        displayName: { zh: '像素君' },
        profession: { zh: 'UI设计师' },
        avatar: 'avatars/expert.png',
        tags: [{ zh: 'UI设计' }],
        quickPrompts: [{ zh: '帮我设计' }],
        categoryId: '01-ProductDesign',
      }),
    );

    expect(Object.keys(manifest).sort()).toEqual([
      'agentsDir',
      'id',
      'kind',
      'lead',
      'members',
      'skillDirs',
      'source',
    ]);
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
