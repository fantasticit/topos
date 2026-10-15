/**
 * 本插件自带的那一节提示词（`70-context.md`）。
 *
 * 与 `@topos/plugin-memory` 那一份逐条同构（理由写在那边）。本节多一条自己的：
 * **`compaction` 这个标志的取值是"这次装没装自动压缩"，不是"装没装本插件"**。
 * `notify` 那一档不给真值——那一节讲的是"运行时会替你压缩历史"，只发提醒时
 * 说这句话就是骗模型。这条约束在组合根那一侧，本文件只钉住标志名与开关语义。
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

import { CONTEXT_PROMPTS_DIR, contextPromptDir } from '@/index';
import { CONTEXT_PLUGIN_ID } from '@/register';
import { CONTEXT_PROMPT_FLAG } from '@/runtime';

const FILE = path.join(CONTEXT_PROMPTS_DIR, '70-context.md');

async function section(): Promise<ReturnType<typeof parsePromptSection>> {
  return parsePromptSection(FILE, await readFile(FILE, 'utf8'));
}

describe('上下文提示词节', () => {
  it('order 落在插件区间里，且高于安全约束节', async () => {
    const parsed = await section();

    expect(parsed.order).toBe(70);
    expect(parsed.order).toBeGreaterThanOrEqual(PLUGIN_ORDER_RANGE.min);
    expect(parsed.order).toBeLessThanOrEqual(PLUGIN_ORDER_RANGE.max);
  });

  it('按插件来源送审能过，换个越界的 order 就被拒', async () => {
    const parsed = await section();

    expect(() => assertOrderAllowed(parsed, contextPromptDir().origin)).not.toThrow();
    expect(() =>
      assertOrderAllowed({ ...parsed, order: 36 }, contextPromptDir().origin),
    ).toThrowError(PromptError);
  });

  it('目录项自报是插件贡献，插件标识与包内那份常量一致', () => {
    const entry = contextPromptDir();

    expect(entry.dir).toBe(CONTEXT_PROMPTS_DIR);
    expect(entry.origin).toEqual({ kind: 'plugin', plugin: CONTEXT_PLUGIN_ID });
  });

  it('when 引用的标志名就是包导出的那一个', async () => {
    expect(await readFile(FILE, 'utf8')).toContain(`when: ${CONTEXT_PROMPT_FLAG}`);
  });

  it('标志为假则上下文节一个字都不在；为真则必在', async () => {
    const always = { id: 'always', order: 1, render: () => '恒在', source: 'test://always' };
    const sections = [always, await section()];

    const closed = assemblePrompt(sections, { flags: { [CONTEXT_PROMPT_FLAG]: false }, vars: {} });
    const opened = assemblePrompt(sections, { flags: { [CONTEXT_PROMPT_FLAG]: true }, vars: {} });

    expect(closed.sections.map((one) => one.id)).not.toContain('context');
    expect(opened.sections.map((one) => one.id)).toContain('context');
    // 回读说明不在这一节里（它挂在压缩标志上，而溢出不看那个标志）：落点是截断附注。
    expect(opened.text).not.toContain('定位符');
  });
});
