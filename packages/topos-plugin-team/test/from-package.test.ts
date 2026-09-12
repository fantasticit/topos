/**
 * 专家包 → `TeamConfig`（`topos-expert-market` 口子 ⑭ 的了结）。
 *
 * 用户的裁决是「team.md 都不对，全部采用 workbuddy 的专家、专家团设计模式」。
 * 本文件钉的是那句话落到代码上的形状，其中**最要害的一条**是团章的落点：
 *
 * > **团章就是主理人的正文。** workbuddy 的实物里没有第二个地方放它——
 * > `third/team/product-strategy-team/agents/product-director.md` 开头就是
 * > 「# 产品战略团队 - 主理人」+ 一张成员表 + 「团队协作机制（铁律）」。
 *
 * 这一条要有用例咬住，因为它的反面**不响**：把团章落成清单里的 `description`
 * 那一句话，装配照样成功、黑板照样在、编排权照样判，只是模型不知道自己要达成什么。
 */
import { describe, expect, it } from 'vitest';

import { loadExpertRoster, parseExpertPackage, type ExpertPackageRoster } from '@topos/core';

import { teamFromExpertPackage } from '@/from-package';
import { TeamError } from '@/types';

const SOURCE = '/pkgs/product-strategy-team/expert.json';

/** 主理人正文：`##` 小节是**实物形态**，而 `TEAM.md` 的 `## ` 恰恰装不下它。 */
const LEAD_BODY = [
  '# 产品战略团队 - 主理人',
  '## 方向明（Fang） · 产品舵手',
  '',
  '你是产品战略团队的主理人。',
  '',
  '## 团队协作机制（铁律）',
  '',
  '所有跨成员的信息流必须经主理人中转，不得互相直连。',
].join('\n');

function agentFile(name: string, body: string): string {
  return ['---', `name: ${name}`, `description: ${name} 的一句话`, '---', '', body, ''].join('\n');
}

function manifestText(extra: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name: 'product-strategy-team',
    description: '产品战略团队：把一句模糊的诉求变成一份照着就能开工的规格',
    expertType: 'team',
    agentName: 'product-director',
    agents: './agents/',
    teamInfo: {
      leadAgent: 'product-director',
      memberAgents: ['requirement-analyst', 'user-researcher'],
    },
    displayName: { en: 'Product Strategy Team', zh: '产品战略团队' },
    displayDescription: { zh: '六个角色把一句模糊的想法变成规格' },
    categoryId: '01-ProductDesign',
    tags: [{ zh: '需求澄清' }],
    members: [
      {
        id: 'product-director',
        name: { zh: '方向明' },
        profession: { zh: '产品舵手' },
        role: 'lead',
      },
      {
        id: 'requirement-analyst',
        name: { zh: '析客' },
        profession: { zh: '需求分析师' },
        role: 'member',
      },
    ],
    ...extra,
  });
}

const FILES: Readonly<Record<string, string>> = {
  'agents/product-director.md': agentFile('product-director', LEAD_BODY),
  'agents/requirement-analyst.md': agentFile('requirement-analyst', '你负责把需求写成规格。'),
  'agents/user-researcher.md': agentFile('user-researcher', '你负责综合用户研究材料。'),
};

function rosterOfText(extra: Readonly<Record<string, unknown>> = {}): ExpertPackageRoster {
  const manifest = parseExpertPackage(SOURCE, manifestText(extra));
  return loadExpertRoster(manifest, (relative) => FILES[relative] ?? null);
}

describe('专家团包 → TeamConfig', () => {
  it('团章就是主理人的正文，一个字不改', () => {
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.charter).toBe(LEAD_BODY);
  });

  it('成员只共享包级团队使命，不继承主理人正文里的调度手册', () => {
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.memberCharter).toBe('产品战略团队：把一句模糊的诉求变成一份照着就能开工的规格');
    expect(config.memberCharter).not.toContain('团队协作机制');
  });

  it('包没写共同使命时使用中性说明，不回退到主理人的角色描述', () => {
    const config = teamFromExpertPackage(rosterOfText({ description: undefined }));

    expect(config.memberCharter).toBe(
      '你属于专家团 product-strategy-team。共同目标与验收标准以当前正式工作项为准。',
    );
    expect(config.memberCharter).not.toContain('product-director 的一句话');
  });

  it('主理人的正文带着 ## 小节，而这正是 TEAM.md 装不下它的地方', () => {
    // 这条不是重复上一条：上一条钉的是"取的是正文"，这一条钉的是**为什么不能
    // 回落到 TEAM.md**——`splitSections` 见到不认识的 `## 标题` 当场抛。
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.charter).toContain('## 团队协作机制（铁律）');
  });

  it('包 id 是团名，主理人是团长，memberAgents 按声明顺序成为成员', () => {
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.name).toBe('product-strategy-team');
    expect(config.leader).toBe('product-director');
    expect(config.members.map((one) => one.name)).toEqual([
      'requirement-analyst',
      'user-researcher',
    ]);
  });

  it('成员名与专家名是同一个 agent 名——「leader 填了成员名」那一类错从源头消失', () => {
    const config = teamFromExpertPackage(rosterOfText());

    for (const member of config.members) {
      expect(member.expert).toBe(member.name);
    }
  });

  it('members[] 里那几位的人名与职业落到成员上，没提的那位两栏都不给', () => {
    const config = teamFromExpertPackage(rosterOfText());
    const [analyst, researcher] = config.members;

    expect(analyst?.displayName).toBe('析客');
    expect(analyst?.profession).toBe('需求分析师');
    // 清单没提 user-researcher：**不给**，让 `display.ts` 那一条回退去接管。
    expect(researcher?.displayName).toBeUndefined();
    expect(researcher?.profession).toBeUndefined();
  });

  it('主理人的人名与职业也从 members[] 落下来——那条「从专家借」的回退在这里借不到', () => {
    /*
     * `TEAM.md` 那一路团长只有一个专家名，人名与职业只能从他用的那个专家借。
     * 包里的主理人**根本不是 `<ws>/experts/*.json`**，借不到任何东西——不落下来的
     * 现象是团队详情最上面那一行写着 `product-director` 这样的英文标识。
     */
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.leaderDisplayName).toBe('方向明');
    expect(config.leaderProfession).toBe('产品舵手');
  });

  it('清单没提主理人时那两栏缺席，而不是空串', () => {
    const config = teamFromExpertPackage(rosterOfText({ members: undefined }));

    expect(config.leaderDisplayName).toBeUndefined();
    expect(config.leaderProfession).toBeUndefined();
  });

  it('包级展示面落到团队自己那几栏上', () => {
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.description).toBe('产品战略团队：把一句模糊的诉求变成一份照着就能开工的规格');
    expect(config.displayName).toBe('产品战略团队');
    expect(config.displayDescription).toBe('六个角色把一句模糊的想法变成规格');
    expect(config.category).toBe('01-ProductDesign');
    expect(config.tags).toEqual(['需求澄清']);
  });

  it('清单没写 description 时回退到主理人那一句——团队清单里不许是空的', () => {
    /*
     * **这条是变异检验补出来的**：把回退改成 `?? ''` 之后一条用例都没红。
     * `TeamConfig.description` 是团队清单里念给模型听的那一句，空串的现象是
     * 「有这么个团队，但它是干什么的没人说得出」——而清单那一栏是可选的
     * （一份没写它的第三方包不该整个装不进来，理由在 `ExpertPackageManifest`）。
     */
    const config = teamFromExpertPackage(rosterOfText({ description: undefined }));

    expect(config.description).toBe('product-director 的一句话');
  });

  it('成员一律不可写——workbuddy 的清单里没有这一栏，缺省就是不能写', () => {
    // 与子代理同一条裁决：写权限要显式声明才有。清单表达不出它，于是这条禁令
    // 在新形态里是**结构上的**，不是一个忘了填的字段。
    const config = teamFromExpertPackage(rosterOfText());

    expect(config.members.every((one) => one.writable === undefined)).toBe(true);
  });

  it('单专家包不是团队，当场抛', () => {
    // 一位专家没有团章、没有成员，把它当团队装起来的结果是一块只有自己的黑板
    // 和一条判不出归属的编排权。
    expect(() =>
      teamFromExpertPackage(
        loadExpertRoster(
          parseExpertPackage(
            '/pkgs/ui-designer/expert.json',
            JSON.stringify({
              name: 'ui-designer',
              description: '界面设计专家',
              expertType: 'agent',
              agentName: 'ui-designer',
            }),
          ),
          () => agentFile('ui-designer', '你是界面设计专家。'),
        ),
      ),
    ).toThrowError(TeamError);
  });

  it('一个成员都没有的专家团当场抛——那不是一个团队', () => {
    expect(() =>
      teamFromExpertPackage(
        rosterOfText({
          teamInfo: { leadAgent: 'product-director', memberAgents: [] },
        }),
      ),
    ).toThrowError(TeamError);
  });
});
