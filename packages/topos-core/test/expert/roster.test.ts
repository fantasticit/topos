/**
 * 名册 → 真的装得上的执行者（`topos-expert-market` 顺序表第 4 步的下半场）。
 *
 * 上半场（`package.test.ts`）钉的是「谁被点了名」，这里钉的是**点到的那些真的
 * 变成了东西、没点到的连文件都不读**：
 *
 *  - 主 agent 的正文 → 一份 `persona` 覆盖（走第 0 步那条白名单）；
 *  - 成员 → 一份 `ExpertSource`，`subagent_start` 按名取得到；
 *  - 没点名的那份 `agents/*.md`，**连读都不读它**。
 *
 * 最后一条是有区分力的那一层：只断言"它不在名单里"的话，一个"先全读进来再过滤"
 * 的实现照样能过——而那种实现会在读到一份坏掉的草稿时整个包起不来。
 */
import { describe, expect, it, vi } from 'vitest';

import { PERSONA_SECTION_ID } from '@/prompt/override';
import { parseExpertPackage } from '@/expert/package';
import {
  expertPackageDefinitions,
  expertPackageSource,
  loadExpertRoster,
  type ExpertPackageDefaults,
} from '@/expert/roster';
import { parseExpertConfig } from '@/expert/parse';
import { ExpertError } from '@/expert/types';

const SOURCE = '/plugins/product-strategy-team/expert.json';

/** 部署级的那份缺省。**清单里没有工具面这一栏**，它只能由宿主给。 */
const DEFAULTS: ExpertPackageDefaults = {
  tools: ['Read', 'Glob', 'Grep'],
  optionalTools: ['OptionalAddon'],
};

function agentFile(name: string, body: string, tools?: string): string {
  return [
    '---',
    `name: ${name}`,
    `description: ${name} 的一句话`,
    ...(tools === undefined ? [] : [`tools: ${tools}`]),
    '---',
    '',
    body,
    '',
  ].join('\n');
}

/** 实物形态：`agents` 是一个目录字符串，且目录里躺着一份没被点名的草稿。 */
const TEAM_MANIFEST = JSON.stringify({
  name: 'product-strategy-team',
  description: '产品战略团队',
  expertType: 'team',
  agents: './agents/',
  teamInfo: {
    leadAgent: 'product-director',
    memberAgents: ['requirement-analyst', 'user-researcher'],
  },
});

const FILES: Readonly<Record<string, string>> = {
  'agents/product-director.md': agentFile('product-director', '你是产品总监，先定方向再谈排期。'),
  'agents/requirement-analyst.md': agentFile('requirement-analyst', '你写 PRD。'),
  'agents/user-researcher.md': agentFile('user-researcher', '你做用户访谈。'),
  // **没被清单点名**：作者随手放进目录的一份草稿。
  'agents/draft-helper.md': agentFile('draft-helper', '你是一份还没写完的草稿。'),
};

function readerOf(
  files: Readonly<Record<string, string>> = FILES,
): (path: string) => string | null {
  return (path: string) => files[path] ?? null;
}

describe('装成可用的执行者', () => {
  it('主 agent 的正文变成一份 persona 覆盖，来源指得回那份文件', () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);

    const roster = loadExpertRoster(manifest, readerOf());

    expect(roster.persona.id).toBe(PERSONA_SECTION_ID);
    expect(roster.persona.source).toBe('/plugins/product-strategy-team/agents/product-director.md');
    expect(roster.persona.body).toContain('你是产品总监');
  });

  it('成员按名取得到，取回来的是一份读得回的专家配置', async () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);
    const source = expertPackageSource(loadExpertRoster(manifest, readerOf()), DEFAULTS);

    expect(await source.list()).toEqual(['requirement-analyst', 'user-researcher']);
    const text = await source.load('requirement-analyst');
    const config = parseExpertConfig(text as string, 'requirement-analyst');

    expect(config.description).toBe('requirement-analyst 的一句话');
    expect(config.tools).toEqual(['Read', 'Glob', 'Grep']);
    expect(config.optionalTools).toEqual(['OptionalAddon']);
  });

  it('agent 声明的宿主工具与外部工具进入可选白名单，未安装时不阻断专家包', async () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);
    const files = {
      ...FILES,
      'agents/requirement-analyst.md': agentFile(
        'requirement-analyst',
        '你查询金融数据。',
        'Read, connect_cloud_service, remote__finance__quote',
      ),
    };
    const source = expertPackageSource(loadExpertRoster(manifest, readerOf(files)), DEFAULTS);
    const config = parseExpertConfig(
      (await source.load('requirement-analyst')) as string,
      'requirement-analyst',
    );

    expect(config.tools).toEqual(['Read', 'Glob', 'Grep']);
    expect(config.optionalTools).toEqual([
      'OptionalAddon',
      'connect_cloud_service',
      'remote__finance__quote',
    ]);
  });

  it('主 agent 不在成员名单里：它是被召唤的那一位，不是被派出去的那一位', async () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);
    const source = expertPackageSource(loadExpertRoster(manifest, readerOf()), DEFAULTS);

    expect(await source.list()).not.toContain('product-director');
    expect(await source.load('product-director')).toBeNull();
  });

  it('清单没点名的那份草稿：不在名单里，而且连读都没读它', async () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);
    const read = vi.fn(readerOf());

    const source = expertPackageSource(loadExpertRoster(manifest, read), DEFAULTS);

    expect(await source.list()).not.toContain('draft-helper');
    expect(await source.load('draft-helper')).toBeNull();
    expect(read.mock.calls.map(([path]) => path)).not.toContain('agents/draft-helper.md');
  });

  it('点了名却没有定义文件时当场抛，不静默少一个人', () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);
    const missing = { ...FILES };
    delete (missing as Record<string, string>)['agents/user-researcher.md'];

    expect(() => loadExpertRoster(manifest, readerOf(missing))).toThrowError(ExpertError);
  });

  /**
   * **单专家包那一位既是人格、也是派得动的那一个。**
   *
   * 这条曾经断言的是 `list()` 为空，理由抄的是团队那一条（「主 agent 是被召唤的那位，
   * 不是被派出去的那位」）。团队那条成立，因为团章写着「成员不许派子代理」，把团长
   * 放进名单会让那条规矩当场没有对象；**单专家包里没有团章，也没有成员**——把它排除
   * 掉的结果是这个包一个执行者都不贡献，它的正文在召唤做出来之前一次都到不了模型。
   * 12 个单专家包全是这个形状。
   */
  it('单专家包那一位派得出去：它是这个包唯一的执行者，排除它等于整个包不贡献任何东西', async () => {
    const manifest = parseExpertPackage(
      '/plugins/ui-designer/expert.json',
      JSON.stringify({
        name: 'ui-designer',
        description: '界面设计专家',
        expertType: 'agent',
        agentName: 'ui-designer',
        agents: ['./agents/ui-designer.md'],
      }),
    );
    const roster = loadExpertRoster(
      manifest,
      readerOf({ 'agents/ui-designer.md': agentFile('ui-designer', '你是 UI 设计师。') }),
    );

    expect(roster.persona.body).toContain('你是 UI 设计师');
    expect(await expertPackageSource(roster, DEFAULTS).list()).toEqual(['ui-designer']);
  });

  /**
   * **正文得跟着那个名字一起交出去，否则派出去的仍是宿主的人格。**
   *
   * `ExpertSource` 的契约是吐一份 `ExpertConfig` 文本，而 `ExpertConfig` 里**没有正文
   * 这一栏**、也不该有（`expert/types.ts`：配置是数据不是代码，正文是提示词的事）。
   * 于是这份定义只能走另一条道递到子代理那一层——没有这个映射，`agent-file.ts` /
   * `personaOverrideOf` / `AgentConfig.expert.definition` 三样全都是零调用者。
   */
  it('派得出去的那些人，正文按名字取得回来——成员在里面，团队主理人不在', () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);

    const definitions = expertPackageDefinitions(loadExpertRoster(manifest, readerOf()));

    expect([...definitions.keys()]).toEqual(['requirement-analyst', 'user-researcher']);
    expect(definitions.get('requirement-analyst')?.body).toBe('你写 PRD。');
    // 名单与正文表**必须是同一批人**：一边有一边没有的那一位，派出去时静静地用了
    // 宿主的人格，而没有任何一处会报错。
    expect(definitions.has('product-director')).toBe(false);
  });

  it('agents 字段缺席时照样装得起来（software-company 的实物形态）', () => {
    const manifest = parseExpertPackage(
      SOURCE,
      JSON.stringify({
        name: 'software-company',
        description: '软件交付团队',
        expertType: 'team',
        agentName: 'software-team-lead',
        teamInfo: { leadAgent: 'software-team-lead', memberAgents: ['software-engineer'] },
      }),
    );
    const roster = loadExpertRoster(
      manifest,
      readerOf({
        'agents/software-team-lead.md': agentFile('software-team-lead', '你是交付总监。'),
        'agents/software-engineer.md': agentFile('software-engineer', '你写代码。'),
      }),
    );

    expect(roster.members.map((one) => one.name)).toEqual(['software-engineer']);
  });

  it('部署缺省的工具白名单为空时当场抛：一个工具都没有的成员派出去也干不了活', () => {
    const manifest = parseExpertPackage(SOURCE, TEAM_MANIFEST);
    const roster = loadExpertRoster(manifest, readerOf());

    expect(() => expertPackageSource(roster, { tools: [] })).toThrowError(ExpertError);
  });
});
