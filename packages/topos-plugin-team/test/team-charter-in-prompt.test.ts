/**
 * **团章必须进系统提示词。**
 *
 * `TeamConfig.charter` 的文档写着它是「唯一的共享真相（目标与验收标准）……成员的私有
 * 上下文互不可见，黑板上是各自的结论；**只有这一段是所有人共享的前提**」，而
 * `topos-team-runtime` 的 proposal 把「团章进系统提示词」列为团队三样之一。
 *
 * 实测发现这条从来没兑现：用户选了 `review-board`、`team.json` 落盘正确、`35-team.md`
 * 这一节也装上了，但那节是**静态通则**（"你在一个团队里工作"、黑板怎么用），
 * 一个字都没提这个团队的目标、验收标准与成员名单。`charter` 被 `parseTeamConfig`
 * 解析出来、存进 `TeamConfig`，然后**全仓没有任何消费者**——模型永远看不到它。
 *
 * 用户看到的现象是「选了团队但它没照团队的方式干活」：模型确实拿到了黑板工具与
 * 编排权闸门，却不知道自己在哪个团队、要达成什么、能把活派给谁。
 *
 * 这条用例钉的是**模型看得见**，所以断言落在装配结果的文本上，而不是"某个字段被传进去了"
 * ——后者在 `charter` 零消费者的那段时间里同样是绿的。
 */
import { assemblePrompt, loadPromptSections } from '@core/prompt';
import { createNodePromptFileSystem } from '@core/node/prompt-fs';
import { BUILTIN_PROMPTS_DIR, PROMPT_VAR_NAMES, promptFlagsOf } from '@core/composition';

import { teamPromptVars } from '@/prompt';
import { TEAM_CONFIG_KEY, TEAM_PROMPTS_DIR, teamPromptFlags } from '@/runtime';
import type { TeamConfig } from '@/types';

import { describe, expect, it } from 'vitest';

const CONFIG: TeamConfig = {
  name: 'review-board',
  description: '对一份已有产出做多视角把关。',
  charter: '对一份**已经存在**的产出把关，交回一个明确的结论：能过，或不能过且列出必须改的东西。',
  leader: 'reviewer',
  members: [
    { name: '审阅', expert: 'reviewer' },
    { name: '核查', expert: 'fact-checker' },
    { name: '记录', expert: 'writer', writable: true },
  ],
};

/*
 * 与 `agent.ts` 装配时同一套：缺变量 `renderTemplate` 会抛，所以必须给全。
 *
 * **core 那一半从导出的闭集派生，不抄名单**：核心加一个变量（真发生过，`runtimeInventory`），
 * 抄了名单的每个插件包各红一次，而红的原因与它们要守的东西毫无关系。
 * `skillCatalog` / `expertCatalog` 不在闭集里（各自随插件那一节走），所以单列。
 */
const BASE_VARS = {
  ...Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`])),
  skillCatalog: '（无）',
  expertCatalog: '（无）',
};

async function assembleWith(vars: Readonly<Record<string, string>>, team: unknown) {
  /*
   * **两个目录都要读**：core 的 `prompts/` 与本包的 `prompts/`。团队那两节已经跟着
   * 本包走了（`68-team.md` / `64-team-admin.md`），只读 core 的话下面那些断言全都在
   * 找一段根本没被装进来的文本——它们会红，但红的原因与被测行为无关。
   */
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, TEAM_PROMPTS_DIR)),
  ];
  return assemblePrompt(sections, {
    /*
     * **两份标志合起来**：core 自己那份（技能 / 产物）与团队那份。
     * 团队搬走之后 `promptFlagsOf` 里已经没有 `team` 这一行了——照旧只传它的话，
     * `68-team.md` 的 `when: team` 会引用一个未声明的标志，整份提示词当场装不出来。
     */
    flags: {
      ...promptFlagsOf({}),
      ...teamPromptFlags(team === undefined ? {} : { extensions: { [TEAM_CONFIG_KEY]: team } }),
    },
    vars: { ...BASE_VARS, ...vars },
  });
}

describe('带团队时，团章进系统提示词', () => {
  it('团章正文出现在模型看得见的那段文本里', async () => {
    const prompt = await assembleWith(teamPromptVars(CONFIG), { config: CONFIG });

    expect(prompt.text).toContain('能过，或不能过且列出必须改的东西');
  });

  it('团队名与成员名单也在——不知道能派给谁，编排权就是一句空话', async () => {
    const prompt = await assembleWith(teamPromptVars(CONFIG), { config: CONFIG });

    expect(prompt.text).toContain('review-board');
    for (const member of CONFIG.members) {
      expect(prompt.text).toContain(member.name);
      expect(prompt.text).toContain(member.expert);
    }
  });

  /**
   * **谁能写文件要说出来。** 成员缺省只读（与子代理同一条裁决），团长不知道这件事就会
   * 把要落盘的活派给一个只读的人，而那次失败发生在成员那一侧、团长只看到一句失败。
   */
  it('可写与不可写都写在成员那一行上，不靠节里的格式说明', async () => {
    const prompt = await assembleWith(teamPromptVars(CONFIG), { config: CONFIG });
    /*
     * 只在**成员名单那几行**里找：正文里「记录」二字另有出处（"每一次输入都已被记录"），
     * 拿它当判据会命中一句毫不相干的话——第一版就是这么写的，于是断言测的是别的东西。
     */
    const roster = prompt.text
      .split('\n')
      .filter((row) => row.startsWith('- ') && row.includes('——'));
    const writable = roster.find((row) => row.includes('记录'));
    const readOnly = roster.find((row) => row.includes('审阅'));

    expect(writable).toMatch(/(?<!不)可写/u);
    expect(readOnly).toContain('不可写');
  });

  it('成员收到成员契约和共享团章，不收到主理人的调度手册', async () => {
    const prompt = await assembleWith(teamPromptVars(CONFIG), {
      config: CONFIG,
      actor: { team: CONFIG.name, role: 'member', member: '记录' },
    });

    expect(prompt.sections.map((section) => section.id)).toContain('team-member');
    expect(prompt.sections.map((section) => section.id)).not.toContain('team');
    expect(prompt.text).not.toContain('work_create');
    expect(prompt.text).toContain('不能过且列出必须改的东西');
    expect(prompt.text).toContain('blackboard_read');
  });

  it('专家团包可给成员安全团章，隔离主理人正文中的调度说明', async () => {
    const packaged = {
      ...CONFIG,
      charter: `${CONFIG.charter}\n主理人使用 work_create 安排成员。`,
      memberCharter: '共同目标：给出可验证的评审结论。',
    };
    const prompt = await assembleWith(teamPromptVars(packaged), {
      config: packaged,
      actor: { team: packaged.name, role: 'member', member: '记录' },
    });

    expect(prompt.text).toContain('共同目标：给出可验证的评审结论。');
    expect(prompt.text).not.toContain('主理人使用 work_create');
  });

  it('不带团队时那一节整个不出现，也不会因为缺变量而炸', async () => {
    const prompt = await assembleWith(teamPromptVars(undefined), undefined);

    expect(prompt.sections.map((section) => section.id)).not.toContain('team');
    expect(prompt.text).not.toContain('review-board');
  });
});
