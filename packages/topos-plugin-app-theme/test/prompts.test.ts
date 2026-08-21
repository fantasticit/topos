/**
 * 本包自带的那一节提示词（`58-app-theme.md`）。
 *
 * 与 `@topos/plugin-vision/test/prompts.test.ts` 逐条同构，理由逐条相同：
 *
 *  1. **order 落在插件区间里**（`PLUGIN_ORDER_RANGE = [50, 89]`，下界严格高于安全约束节）；
 *  2. **`origin` 必须声明成插件**，忘了写这一行区间约束整条失效；
 *  3. **`when` 里的标志名必须与包导出的常量一致**。不一致的后果不是「这一节不出现」，
 *     是整份系统提示词**装不出来**（`UNKNOWN_FLAG`）。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  PLUGIN_ORDER_RANGE,
  PromptError,
  assemblePrompt,
  assertOrderAllowed,
  parsePromptSection,
} from '@topos/core';

import { APP_THEME_PLUGIN_ID, APP_THEME_PROMPTS_DIR, appThemePromptDir } from '@/index.js';
import { APP_THEME_PROMPT_FLAG } from '@/runtime.js';
import { THEME_TYPOGRAPHY_TOOL_NAME } from '@/config.js';

const FILE = path.join(APP_THEME_PROMPTS_DIR, '58-app-theme.md');

async function section(): Promise<ReturnType<typeof parsePromptSection>> {
  return parsePromptSection(FILE, await readFile(FILE, 'utf8'));
}

/** 陪跑一节恒真的节：`assemblePrompt` 对「一节都没启用」抛 `EMPTY_ASSEMBLY`。 */
const ALWAYS = { id: 'always', order: 1, render: (): string => '恒在', source: 'test://always' };

describe('外观提示词节', () => {
  it('order 落在插件区间里，且高于安全约束节', async () => {
    const parsed = await section();

    expect(parsed.order).toBe(58);
    expect(parsed.order).toBeGreaterThanOrEqual(PLUGIN_ORDER_RANGE.min);
    expect(parsed.order).toBeLessThanOrEqual(PLUGIN_ORDER_RANGE.max);
  });

  /** **反向断言才杀得死变异**：只断言「现在这份过得了」的话，改回核心来源它照样过。 */
  it('按插件来源送审能过，换个越界的 order 就被拒', async () => {
    const parsed = await section();
    const origin = appThemePromptDir().origin;

    expect(() => assertOrderAllowed(parsed, origin)).not.toThrow();
    expect(() => assertOrderAllowed({ ...parsed, order: 25 }, origin)).toThrowError(PromptError);
  });

  it('目录项自报是插件贡献，插件标识与包内那份常量一致', () => {
    const entry = appThemePromptDir();

    expect(entry.dir).toBe(APP_THEME_PROMPTS_DIR);
    expect(entry.origin).toEqual({ kind: 'plugin', plugin: APP_THEME_PLUGIN_ID });
  });

  it('when 引用的标志名就是包导出的那一个', async () => {
    expect(await readFile(FILE, 'utf8')).toContain(`when: ${APP_THEME_PROMPT_FLAG}`);
  });

  it('这一块没装时整节一个字都不进提示词——摘掉主题包不该让模型读到一段它做不到的事', async () => {
    const sections = [ALWAYS, await section()];

    const off = assemblePrompt(sections, { flags: { [APP_THEME_PROMPT_FLAG]: false }, vars: {} });
    const on = assemblePrompt(sections, { flags: { [APP_THEME_PROMPT_FLAG]: true }, vars: {} });

    expect(off.sections.map((one) => one.id)).toEqual(['always']);
    expect(on.sections.map((one) => one.id)).toEqual(['always', 'app-theme']);
    expect(on.text).toContain(THEME_TYPOGRAPHY_TOOL_NAME);
  });

  /**
   * **不许点名别的插件的工具。**
   *
   * 这一节此前写着「先用 `image_generate` 画一张」，而它只跟 `appTheme` 走，与生图配没配
   * 无关——于是没配生图的机器上，模型被教了一件它手上没有的工具。那正是实测撞过的形态：
   * 装上一条问了必然失败的路，模型会反复重试直到把步数耗光。
   *
   * **为什么不拆成一节 `when: imageGen`**（那个标志确实存在、两个组合根也都无条件合并它）：
   * core 对未声明的标志是**抛错**，所以那样做等于让本包的提示词依赖 `@topos/plugin-vision`
   * 装在场——谁把视觉从组合根里摘掉，整份系统提示词在装配期就炸，应用起不来。用一次跨插件
   * 的隐式耦合换一句更精确的措辞，方向与「插件之间不互相认得」正好相反。
   *
   * 断的是**整份装出来的正文**而不是这一个文件：将来这一节被拆成两份，漏网的那份同样会红。
   */
  it('不点名任何一件别的插件的工具——没装那块的机器上不该被教一件手上没有的工具', async () => {
    const on = assemblePrompt([ALWAYS, await section()], {
      flags: { [APP_THEME_PROMPT_FLAG]: true },
      vars: {},
    });

    for (const foreign of ['image_generate', 'image_describe', 'artifact_publish', 'Skill']) {
      expect(on.text).not.toContain(foreign);
    }
  });
});
