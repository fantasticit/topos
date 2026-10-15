/**
 * **已登记的专家与专家团不是上限——提示词必须说得出这一条，以及怎么建。**
 *
 * ## 实测的坏形态
 *
 * 组队那一节此前只说了两件事：什么时候值得组队、团章要写实。**「现成的都对不上怎么办」
 * 一个字都没有**，而子代理那一节更进一步——它写着「可派的专家：N 位」，一个句号收尾，
 * 读起来就是一份闭集。于是模型在清单里挑不出人时，要么硬挑一个最像的，要么干脆自己扛；
 * 而 `expert_create` / `team_create` 明明就在它手上。
 *
 * 现象是「它从来不自己组队」，且没有任何一处会报错——两个工具装着、描述也写着，
 * 只是没有任何一句策略告诉它这条路存在。
 *
 * ## 为什么创建规范只能写在这一节
 *
 * 那两个工具属于**管理面**（`TEAM_ADMIN_TOOL_NAMES`），标志是 `teamAdmin`，而它与
 * 团队那一节的条件**相反**、且成员身份下恒假。命令行那个组合根压根不装管理面
 * （`runtime-plugin-wiring.ts` 上写着「也没有 `TEAM_ADMIN_CONFIG_KEY`」）。
 * 把「用 expert_create 建一个」写进子代理那一节的话，命令行里的每一轮请求都会带着
 * 一句教模型去调它手上没有的工具的话——那正是本仓记着的那笔老账。
 *
 * 所以这份用例的两半缺一不可：**开着时说得出**，**关着时一个字都不在**。
 */
import { assemblePrompt, loadPromptSections } from '@core/prompt';
import { createNodePromptFileSystem } from '@core/node/prompt-fs';
import { BUILTIN_PROMPTS_DIR, PROMPT_VAR_NAMES, promptFlagsOf } from '@core/composition';
import { describe, expect, it } from 'vitest';

import { TEAM_ADMIN_TOOL_NAMES } from '@/admin-tools';
import { teamAdminPromptVars, teamPromptVars } from '@/prompt';
import { TEAM_ADMIN_CONFIG_KEY, TEAM_PROMPTS_DIR, teamPromptFlags } from '@/runtime';

const BASE_VARS = {
  ...Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`])),
  skillCatalog: '（无）',
  expertCatalog: '（无）',
};

/** `[team_start, team_create, expert_create]` —— 位置即 `createTeamAdminTools` 的顺序。 */
const [TEAM_START, TEAM_CREATE, EXPERT_CREATE] = TEAM_ADMIN_TOOL_NAMES;

/** 管理面这一轮读到的已登记名字——渲染进节里，模型不必靶着报错或别的插件的工具去打探。 */
const ROSTER = { teams: ['review-board', 'delivery'], experts: ['reviewer', 'writer'] };

async function assembleWith(admin: boolean) {
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, TEAM_PROMPTS_DIR)),
  ];
  return assemblePrompt(sections, {
    flags: {
      ...promptFlagsOf({}),
      ...teamPromptFlags(admin ? { extensions: { [TEAM_ADMIN_CONFIG_KEY]: {} } } : {}),
    },
    vars: { ...BASE_VARS, ...teamPromptVars(undefined), ...teamAdminPromptVars(ROSTER) },
  });
}

describe('组队那一节：清单不是上限，且说得出怎么建', () => {
  /**
   * 三个工具名都从 `TEAM_ADMIN_TOOL_NAMES` 取，不写字面量：某天有人改了工具名，
   * 这条会红——而"提示词教模型调一个不存在的工具"本来是不会红的。
   */
  it('点得出建专家与建团队各用哪个工具，以及召集是另一步', async () => {
    const prompt = await assembleWith(true);

    expect(prompt.text).toContain(EXPERT_CREATE);
    expect(prompt.text).toContain(TEAM_CREATE);
    expect(prompt.text).toContain(TEAM_START);
  });

  /**
   * **「不是上限」这句话本身要在。** 只点出工具名是不够的：一段只写着「用 team_create
   * 建一个团队」的说明，读起来仍然像是在描述一个它平时用不上的入口。
   */
  it('明说已登记的那些不是上限', async () => {
    const prompt = await assembleWith(true);

    expect(prompt.text).toContain('不是上限');
  });

  /**
   * **顺序是一条会做错的事**：团队的成员表与团长填的都是专家名，专家不存在时
   * `assertTeamExpertsExist` 当场拒掉整条 `team_create`。模型不知道这件事的话，
   * 它会先建团队、撞一次拒绝、再回头建专家——一次本可避免的往返。
   */
  it('说得出先建专家再建团队', async () => {
    const prompt = await assembleWith(true);

    expect(prompt.text).toContain('顺序不能反');
  });

  /**
   * **白名单只能收窄**，这是模型不知道就一定会踩的那一条：它会给新专家写上自己
   * 手上没有的工具名，而 `resolveExpertConfig` 是抛错不是过滤，整条当场被拒。
   */
  it('说得出新专家的工具白名单只能从自己手上有的里挑', async () => {
    const prompt = await assembleWith(true);

    expect(prompt.text).toContain('白名单');
    expect(prompt.text).toContain('手上有的工具');
  });

  /**
   * **关着的时候一个字都不在。** 命令行那个组合根不装管理面，而这一节里点名的三个
   * 工具它一个都没有——留在提示词里就是每一轮都教模型去调不存在的东西。
   */
  /**
   * **已登记的团队名写在节里，专家只报数。** 团队名单从前只在 `team_start` 报「没有这个
   * 团队」时才列出来，事实在装配时已经在手里，直接渲染；专家名单与子代理那边
   * `expertRoster` 同一条裁决——三十余位的名单每轮都发是七千多字符，名字按需取
   * （`team_create` 被拒时回执列出）。也不再让模型去调别的插件的 `subagent_experts`。
   */
  it('已登记的团队名渲染进节里，专家只报数、名字不进系统提示词', async () => {
    const prompt = await assembleWith(true);

    for (const name of ROSTER.teams) {
      expect(prompt.text).toContain(name);
    }
    expect(prompt.text).toContain(`${String(ROSTER.experts.length)} 位`);
    for (const name of ROSTER.experts) {
      expect(prompt.text).not.toContain(name);
    }
    expect(prompt.text).not.toContain('subagent_experts');
  });

  it('没有管理面时，这一节连同那三个工具名整个不出现', async () => {
    const prompt = await assembleWith(false);

    expect(prompt.sections.map((section) => section.id)).not.toContain('team-admin');
    expect(prompt.text).not.toContain(EXPERT_CREATE);
    expect(prompt.text).not.toContain(TEAM_CREATE);
    expect(prompt.text).not.toContain('不是上限');
  });
});
