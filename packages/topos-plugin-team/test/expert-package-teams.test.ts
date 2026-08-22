/**
 * 专家包做成的团队来源，以及它与工作区那一路的叠加。
 *
 * 两条性质分开测，因为它们守的是不同的事故：
 *
 *  1. **只收 `expertType: team`。** 收下单专家的话，一位专家会变成一个"团队"，
 *     而那个团队的黑板只有他自己、编排权判不出归属——两样都不报错。
 *  2. **工作区盖过随仓预制。** 反过来的话，用户在 `<ws>/teams/` 里改的那一份
 *     永远不生效，而界面上它明明在列表里。
 */
import { describe, expect, it } from 'vitest';

import { loadExpertRoster, parseExpertPackage, type ExpertPackageRoster } from '@topos/core';

import { expertPackageTeams, overlayTeams } from '@/from-package';
import type { TeamConfig, TeamName, TeamSource } from '@/types';

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 的一句话`, '---', '', body, ''].join('\n');
}

function teamRoster(id: string, charter: string): ExpertPackageRoster {
  const manifest = parseExpertPackage(
    `/pkgs/${id}/expert.json`,
    JSON.stringify({
      name: id,
      description: `${id} 的一句话`,
      expertType: 'team',
      agentName: 'lead',
      teamInfo: { leadAgent: 'lead', memberAgents: ['helper'] },
    }),
  );
  const files: Readonly<Record<string, string>> = {
    'agents/lead.md': agentFile('lead', charter),
    'agents/helper.md': agentFile('helper', '你帮忙。'),
  };
  return loadExpertRoster(manifest, (relative) => files[relative] ?? null);
}

function soloRoster(id: string): ExpertPackageRoster {
  const manifest = parseExpertPackage(
    `/pkgs/${id}/expert.json`,
    JSON.stringify({
      name: id,
      description: `${id} 的一句话`,
      expertType: 'agent',
      agentName: 'solo',
    }),
  );
  return loadExpertRoster(manifest, () => agentFile('solo', '你自己干。'));
}

function memoryTeams(configs: readonly TeamConfig[]): TeamSource {
  const table = new Map(configs.map((one) => [one.name, one]));
  return {
    async list(): Promise<readonly TeamName[]> {
      return [...table.keys()];
    },
    async load(name: TeamName): Promise<TeamConfig | null> {
      return table.get(name) ?? null;
    },
  };
}

describe('专家包做成的团队来源', () => {
  it('只列出专家团，单专家包一个都不进来', async () => {
    const source = expertPackageTeams([
      teamRoster('product-strategy-team', '# 团章'),
      soloRoster('ui-designer'),
    ]);

    expect(await source.list()).toEqual(['product-strategy-team']);
    expect(await source.load('ui-designer')).toBeNull();
  });

  it('取出来的团章是主理人的正文', async () => {
    const source = expertPackageTeams([teamRoster('t', '# 团章\n\n把事说清楚。')]);

    expect((await source.load('t'))?.charter).toBe('# 团章\n\n把事说清楚。');
  });

  it('没有 save——这一批是安装内容，写它要先改安装', async () => {
    // `team_create` 据这一条如实报「这个来源不支持新建」。给一个空实现最糟：
    // 模型会以为建好了，然后召集不到。
    const source = expertPackageTeams([teamRoster('t', '# 团章')]);

    expect(source.save).toBeUndefined();
  });

  it('一份翻不出来的包在构造那一刻就炸，不是等到用户点了那张卡才炸', () => {
    const broken = teamRoster('t', '# 团章');
    const empty: ExpertPackageRoster = {
      ...broken,
      manifest: { ...broken.manifest, members: [] },
      members: [],
    };

    expect(() => expertPackageTeams([empty])).toThrowError();
  });
});

describe('两层团队来源的叠加', () => {
  const builtin = expertPackageTeams([teamRoster('product-strategy-team', '预制的团章')]);

  it('工作区自己那份盖过随仓预制的同名团队', async () => {
    const own = memoryTeams([
      {
        name: 'product-strategy-team',
        description: '我改过的',
        charter: '我自己的团章',
        leader: 'me',
        members: [{ name: '甲', expert: 'me' }],
      },
    ]);

    expect((await overlayTeams(own, builtin).load('product-strategy-team'))?.charter).toBe(
      '我自己的团章',
    );
  });

  it('两层的名字并起来，且不重复', async () => {
    const own = memoryTeams([
      {
        name: 'product-strategy-team',
        description: '我改过的',
        charter: '我自己的团章',
        leader: 'me',
        members: [{ name: '甲', expert: 'me' }],
      },
      {
        name: 'my-team',
        description: '我自己建的',
        charter: '团章',
        leader: 'me',
        members: [{ name: '甲', expert: 'me' }],
      },
    ]);

    expect([...(await overlayTeams(own, builtin).list())].sort()).toEqual([
      'my-team',
      'product-strategy-team',
    ]);
  });

  it('save 跟着工作区那一层走——新建的团队不落进安装目录', async () => {
    const saved: string[] = [];
    const own: TeamSource = {
      ...memoryTeams([]),
      async save(name: TeamName): Promise<void> {
        saved.push(name);
      },
    };

    await overlayTeams(own, builtin).save?.('brand-new', {
      name: 'brand-new',
      description: '一句话',
      charter: '团章',
      leader: 'me',
      members: [{ name: '甲', expert: 'me' }],
    });

    expect(saved).toEqual(['brand-new']);
  });
});
