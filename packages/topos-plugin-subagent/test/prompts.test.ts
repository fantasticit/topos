/**
 * 本包那两节提示词**按标志开关**。
 *
 * 它此前是 core 的 `test/composition/prompt-section-flags.test.ts` 里的一个 `it`；
 * 节跟着实现搬过来之后，留在那边会变成恒假的用例——core 的 `prompts/` 下已经没有
 * 这一节，`closed` 与 `opened` 两侧都找不到它。判据一字未改。
 *
 * **这里只断言结构，不断言文案**：节在不在、节里点到的工具名在不在工具表里、
 * 变量兜底值里有没有内部词。措辞是模型可见文本，改一次措辞不该让用例变红。
 */
import { createRequire } from 'node:module';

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
  EXPERT_ROSTER_VAR,
  SUBAGENT_ASK_PROMPT_FLAG,
  SUBAGENT_PROMPTS_DIR,
  SUBAGENT_PROMPT_FLAG,
  subagentPromptFlags,
  subagentPromptVars,
} from '@/runtime';
import { SUBAGENT_RETRY_OF_FIELD, SUBAGENT_TOOL_NAMES } from '@/tools';

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/*
 * **从 core 导出的闭集派生，不抄一份名单**（理由与 `@topos/plugin-work` 那份逐字相同：
 * 核心加一个变量，每个抄了名单的插件包各红一次，而红的原因与它们要守的东西无关）。
 */
const VARS = Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`]));

/** 子代理节的 id 与确认闸那一小节的 id。 */
const SECTION = 'subagent';
const ASK_SECTION = 'subagent-ask';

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
    flags: {
      ...off(),
      [SUBAGENT_PROMPT_FLAG]: false,
      [SUBAGENT_ASK_PROMPT_FLAG]: false,
      ...patch,
    },
    vars: { ...VARS, ...subagentPromptVars(expertCount) },
  });
}

/** 装配结果里出现的全部 `subagent_xxx` 形工具名。 */
function toolNamesIn(text: string): readonly string[] {
  return [...new Set(text.match(/\bsubagent_[a-z_]+\b/gu) ?? [])];
}

describe('本包的提示词节按标志开关', () => {
  it('subagent 为假则子代理节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(closed.sections.some((section) => section.id === SECTION)).toBe(false);
    expect(toolNamesIn(closed.text)).toEqual([]);
    expect(opened.sections.some((section) => section.id === SECTION)).toBe(true);
  });

  /**
   * **确认闸那一段是独立的小节**：`when: subagentAsk`。没有确认闸的部署里它一个字
   * 都不出现——否则模型会按「用户会当场确认」的假设行事，而没有人会来确认。
   */
  it('subagentAsk 为假则确认闸那一小节不在；为真则紧跟子代理节之后', async () => {
    const without = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });
    const withAsk = await assembleWith({
      [SUBAGENT_PROMPT_FLAG]: true,
      [SUBAGENT_ASK_PROMPT_FLAG]: true,
    });

    expect(without.sections.some((section) => section.id === ASK_SECTION)).toBe(false);
    const ids = withAsk.sections.map((section) => section.id);
    expect(ids.indexOf(ASK_SECTION)).toBe(ids.indexOf(SECTION) + 1);
  });

  /**
   * **标志的翻译只有一处**：`subagentPromptFlags` 读的与派生运行扩展装不装读的是
   * 同一个键，确认闸那个标志读的与建工具时有没有 `ask` 是同一个字段。
   * 让组合根自己写 `{ subagent: … }` 的话，"提示词说你有三个工具、工具表里
   * 一个都没有"这种组合迟早出现，而它不报错——模型会照着说明去调一个不存在的工具。
   */
  it('标志与"这次装没装"同源：配置口袋里有那个键才为真，有 ask 才有确认闸', () => {
    const ask = async () => ({ outcome: 'unavailable' as const });

    expect(subagentPromptFlags({ extensions: { 'topos.subagent': {} } })).toEqual({
      [SUBAGENT_PROMPT_FLAG]: true,
      [SUBAGENT_ASK_PROMPT_FLAG]: false,
    });
    expect(subagentPromptFlags({ extensions: { 'topos.subagent': { ask } } })).toEqual({
      [SUBAGENT_PROMPT_FLAG]: true,
      [SUBAGENT_ASK_PROMPT_FLAG]: true,
    });
    expect(subagentPromptFlags({})).toEqual({
      [SUBAGENT_PROMPT_FLAG]: false,
      [SUBAGENT_ASK_PROMPT_FLAG]: false,
    });
  });

  /** order 落在插件区间里，也就落在安全约束节之后（搬家那次重排的净效果）。 */
  it('这一节排在安全约束节之后', async () => {
    const opened = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });
    const orderOf = (id: string): number =>
      opened.sections.findIndex((section) => section.id === id);

    expect(orderOf('safety')).toBeLessThan(orderOf(SECTION));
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
    expect(opened.sections.some((section) => section.id === SECTION)).toBe(true);
    expect(opened.text).toContain(SUBAGENT_RETRY_OF_FIELD);
  });

  /** 两节里点到的每一个 `subagent_*` 工具名都在本包真交出去的工具表里。 */
  it('两节点到的工具名都在工具表里', async () => {
    const opened = await assembleWith({
      [SUBAGENT_PROMPT_FLAG]: true,
      [SUBAGENT_ASK_PROMPT_FLAG]: true,
    });
    const mentioned = toolNamesIn(opened.text);
    const known: readonly string[] = SUBAGENT_TOOL_NAMES;

    expect(mentioned.length).toBeGreaterThan(0);
    expect(mentioned.filter((name) => !known.includes(name))).toEqual([]);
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

  /**
   * **兜底说的是状态本身，不是编一个数字，也不带内部词。**
   *
   * 「有 0 位」会让模型直接放弃派人；「本次装配没有报数」把装配这个开发者词汇
   * 写给了模型。判据落在"不是一个数、不含内部词"上，不落在那几个字长什么样。
   */
  it('组合根没报数时那一格不是数字，也不带内部词', async () => {
    const fallback = subagentPromptVars()[EXPERT_ROSTER_VAR] ?? '';
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(fallback).not.toBe('');
    expect(fallback).not.toMatch(/\d/u);
    // 事实源 + 本条追加的「本次」（兜底文字说的是状态，不是这一次运行）。
    for (const word of [...INTERNAL_JARGON_WORDS, '本次']) {
      expect(fallback).not.toContain(word);
    }
    expect(assembled.text).toContain(fallback);
    expect(assembled.text).toContain('subagent_experts');
  });

  /**
   * **这一节不点团队管理面的工具名**：那两个工具属于另一个插件（标志 `teamAdmin`
   * 由团队插件声明，团队不在场时引用它会让整份提示词装不出来），而命令行那个
   * 组合根压根不装它。在这一节里点名，等于在命令行的每一轮请求里教模型去调一个
   * 不存在的工具。创建专家的规范归 `64-team-admin.md`，那里才是它真的存在的地方。
   */
  it('管理面那两个工具名一个都不在这一节里', async () => {
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true }, 27);

    expect(assembled.text).not.toContain('expert_create');
    expect(assembled.text).not.toContain('team_create');
  });
});
