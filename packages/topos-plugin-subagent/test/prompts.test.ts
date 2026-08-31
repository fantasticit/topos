/**
 * 本包那一节提示词**按标志开关**。
 *
 * 它此前是 core 的 `test/composition/prompt-section-flags.test.ts` 里的一个 `it`；
 * 节跟着实现搬过来之后，留在那边会变成恒假的用例——core 的 `prompts/` 下已经没有
 * 这一节，`closed` 与 `opened` 两侧都找不到它。判据一字未改。
 */
import { describe, expect, it } from 'vitest';

import {
  BUILTIN_PROMPTS_DIR,
  createBuiltinExperts,
  expertCatalogOf,
  PROMPT_VAR_NAMES,
  promptFlagsOf,
  type PromptFlags,
} from '@core/composition';
import { createNodePromptFileSystem } from '@core/node/prompt-fs';
import { assemblePrompt, loadPromptSections } from '@core/prompt';

import {
  SUBAGENT_PROMPTS_DIR,
  SUBAGENT_PROMPT_FLAG,
  subagentPromptFlags,
  subagentPromptVars,
} from '@/runtime';
import { SUBAGENT_RETRY_OF_FIELD } from '@/tools';

/*
 * **从 core 导出的闭集派生，不抄一份名单**（理由与 `@topos/plugin-work` 那份逐字相同：
 * 核心加一个变量，每个抄了名单的插件包各红一次，而红的原因与它们要守的东西无关）。
 */
const VARS = Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`]));

function off(): PromptFlags {
  return promptFlagsOf({ tools: [] });
}

/**
 * **两个目录都要读**：core 的 `prompts/` 与本包的。
 *
 * 只读本包那一节的话，"为假则一个字都不在"会因为整份提示词只有一节而恒真——
 * 而真正要防的是"它混在一整份提示词里也开得掉关得上"。
 */
async function assembleWith(patch: Readonly<Record<string, boolean>>, expertCount?: number) {
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, SUBAGENT_PROMPTS_DIR)),
  ];
  return assemblePrompt(sections, {
    flags: { ...off(), [SUBAGENT_PROMPT_FLAG]: false, ...patch },
    vars: { ...VARS, ...subagentPromptVars(expertCount) },
  });
}

describe('本包的提示词节按标志开关', () => {
  it('subagent 为假则子代理节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(closed.sections.some((section) => section.id === 'topos_plugin_subagent.main')).toBe(
      false,
    );
    expect(closed.text).not.toContain('输入输出比');
    expect(opened.sections.some((section) => section.id === 'topos_plugin_subagent.main')).toBe(
      true,
    );
    expect(opened.text).toContain('输入输出比');
  });

  /**
   * **标志的翻译只有一处**：`subagentPromptFlags` 读的与派生运行扩展装不装读的是
   * 同一个键。让组合根自己写 `{ subagent: … }` 的话，"提示词说你有三个工具、工具表里
   * 一个都没有"这种组合迟早出现，而它不报错——模型会照着说明去调一个不存在的工具。
   */
  it('标志与"这次装没装"同源：配置口袋里有那个键才为真', () => {
    expect(subagentPromptFlags({ extensions: { 'topos.subagent': {} } })).toEqual({
      [SUBAGENT_PROMPT_FLAG]: true,
    });
    expect(subagentPromptFlags({})).toEqual({ [SUBAGENT_PROMPT_FLAG]: false });
  });

  /** order 落在插件区间里，也就落在安全约束节之后（搬家那次重排的净效果）。 */
  it('这一节排在安全约束节之后', async () => {
    const opened = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });
    const orderOf = (id: string): number =>
      opened.sections.findIndex((section) => section.id === id);

    expect(orderOf('safety')).toBeLessThan(orderOf('topos_plugin_subagent.main'));
  });
});

/**
 * **提示词不许要求模型做它手上没有工具的事。**
 *
 * 这是 `prompts/34-subagent.md` 那笔老账的直接形态：那一节教模型用 `retry_of` 重发，
 * 而 `retry_of` 之所以说得出口，正因为它是 `subagent_start` 真有的入参。这条用例把
 * 两边绑在一起，任一边先改都会红。
 *
 * 它此前住在 core 的 `test/composition/prompt-duplication-discipline.test.ts`；
 * 节与工具现在同包，用例贴着它们放才盯得住。
 */
describe('重复与残留的提示词纪律：子代理那一条', () => {
  it('子代理节点到的重发入参，就是 subagent_start 真有的那一个', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(closed.text).not.toContain(SUBAGENT_RETRY_OF_FIELD);
    expect(opened.sections.some((section) => section.id === 'topos_plugin_subagent.main')).toBe(
      true,
    );
    expect(opened.text).toContain(SUBAGENT_RETRY_OF_FIELD);
  });
});

/**
 * **专家名单从系统提示词里撤掉，换成一句指针。**
 *
 * 这条以前是反过来的（"名字与描述都要在装配结果里"）。改判的理由是实测的体积：
 * `expertCatalogOf` 对随仓那批吐 7,762 字符，整份进 `{{expertCatalog}}`，也就是
 * **每一轮请求都发**——而绝大多数轮次一个专家都不派。判据因此变成：
 * **提示词里只留「不知道就会做错事」的策略，「有什么可用」改成按需检索。**
 *
 * 撤掉之后唯一真正的代价是「模型可能压根不去查」。这一组把那句指针的两个必要条件
 * 钉死：**说得出有多少位**（不然它不知道值不值得去查）、**说得出用哪个工具查**
 * （不然它无从查起）。一个不带数量、不带入口的指针等于没有。
 */
describe('专家名单不进提示词，只留一句指针', () => {
  it('专家的描述一个字都不在装配结果里——那 7 KB 正是这一刀要省的', async () => {
    const catalog = await expertCatalogOf(createBuiltinExperts());
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true }, 8);

    // `researcher` 那份配置里的描述。它在清单里，不该在提示词里。
    const described = catalog.slice(catalog.indexOf('researcher'));
    expect(described.length).toBeGreaterThan(20);
    expect(assembled.text).not.toContain(described.slice(0, 20));
  });

  it('指针说得出有多少位，也说得出用哪个工具去查', async () => {
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true }, 27);

    expect(assembled.text).toContain('27');
    expect(assembled.text).toContain('subagent_experts');
  });

  it('组合根没报数时那一格说的是状态本身，不是一个编出来的数字', async () => {
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(assembled.text).toContain('没有报数');
    expect(assembled.text).toContain('subagent_experts');
  });

  /**
   * **那个数是登记数，不是上限。**
   *
   * 「可派的专家：27 位。」一个句号收尾，读起来就是一份闭集：清单里挑不出人时，
   * 模型要么硬挑一个最像的，要么干脆自己扛——而组建专家那条路（管理面的
   * `expert_create`）明明可能就在它手上。现象是「它从来不自己组队」，且零报错。
   *
   * **这一节只说"手上有那个工具的话"，不点工具名**：那两个工具属于团队管理面
   * （标志 `teamAdmin`），而命令行那个组合根压根不装它。在这一节里点名，等于在
   * 命令行的每一轮请求里教模型去调一个不存在的工具——那笔老账本仓记着。
   * 创建的规范因此归 `64-team-admin.md`，那里才是它真的存在的地方。
   */
  it('那个数说明白是登记数而不是上限，且挑不出人时有下一步', async () => {
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true }, 27);

    expect(assembled.text).toContain('不是上限');
    expect(assembled.text).toContain('组建专家');
    // 管理面那两个工具名一个都不许在这一节里出现——命令行没有它们。
    expect(assembled.text).not.toContain('expert_create');
    expect(assembled.text).not.toContain('team_create');
  });
});
