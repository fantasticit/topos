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
async function assembleWith(patch: Readonly<Record<string, boolean>>, expertCatalog?: string) {
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, SUBAGENT_PROMPTS_DIR)),
  ];
  return assemblePrompt(sections, {
    flags: { ...off(), [SUBAGENT_PROMPT_FLAG]: false, ...patch },
    vars: { ...VARS, ...subagentPromptVars(expertCatalog) },
  });
}

describe('本包的提示词节按标志开关', () => {
  it('subagent 为假则子代理节一个字都不在；为真则必在', async () => {
    const closed = await assembleWith({});
    const opened = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(closed.sections.some((section) => section.id === 'subagent')).toBe(false);
    expect(closed.text).not.toContain('输入输出比');
    expect(opened.sections.some((section) => section.id === 'subagent')).toBe(true);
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

    expect(orderOf('safety')).toBeLessThan(orderOf('subagent'));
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
    expect(opened.sections.some((section) => section.id === 'subagent')).toBe(true);
    expect(opened.text).toContain(SUBAGENT_RETRY_OF_FIELD);
  });
});

/**
 * **专家清单要真的出现在模型看得见的那段文本里。**
 *
 * 这条此前住在 core 的 `test/composition/catalog-wiring.test.ts`——那时 `expertCatalog`
 * 还在 core 的闭集里，由 `agent.ts` 从工作区来源算好塞进变量表。`66-subagent.md`
 * 是它**唯一**的插值处，节跟着本包走之后那个变量也跟着走了。
 *
 * **如实说的降级**：那边那条走的是 `createAgent` 全链路（工作区来源 → 变量 →
 * `system.prompt` 事件），这一条只走到装配结果。少掉的那一段现在由两个组合根的
 * `promptContext.vars` 接线负责，而"忘了接"的后果不是空白——是核心那份兜底值
 * （"本次装配没有提供专家清单"）留在提示词里，那正是下面第二条断言盯的东西。
 */
describe('专家清单进提示词', () => {
  it('工作区里的专家名与它的描述都在装配结果里', async () => {
    const catalog = await expertCatalogOf(createBuiltinExperts());
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true }, catalog);

    expect(assembled.text).toContain('researcher');
    expect(assembled.text).toContain('只读');
  });

  it('不给清单时那一格是兜底说明，不是一段空白——模型据此知道是装配没给', async () => {
    const assembled = await assembleWith({ [SUBAGENT_PROMPT_FLAG]: true });

    expect(assembled.text).toContain('没有提供专家清单');
  });
});
