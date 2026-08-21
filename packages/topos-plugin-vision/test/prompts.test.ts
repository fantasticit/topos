/**
 * 本包自带的**两节**提示词（`54-vision.md` / `55-image-gen.md`）。
 *
 * 与 `@topos/plugin-memory/test/prompts.test.ts` 逐条同构，理由逐条相同：
 *
 *  1. **order 落在插件区间里**（`PLUGIN_ORDER_RANGE = [50, 89]`，下界严格高于安全约束节）；
 *  2. **`origin` 必须声明成插件**，忘了写这一行区间约束整条失效；
 *  3. **`when` 里的标志名必须与包导出的常量一致**。不一致的后果不是「这一节不出现」，
 *     是整份系统提示词**装不出来**（`UNKNOWN_FLAG`）。
 *
 * 本包比样板多守一条，因为它有**两节而不是一节**：两节必须**各自独立**开关。
 * 只配了看图的用户拿到一段教他用 `image_generate` 的提示词，而那个工具不在表里——
 * 这正是把两节合成一节会得到的东西。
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

import { VISION_PLUGIN_ID, VISION_PROMPTS_DIR, visionPromptDir } from '@/index';
import { IMAGE_GEN_PROMPT_FLAG, VISION_PROMPT_FLAG } from '@/runtime';

const FILES = {
  vision: path.join(VISION_PROMPTS_DIR, '54-vision.md'),
  imageGen: path.join(VISION_PROMPTS_DIR, '55-image-gen.md'),
} as const;

async function section(which: keyof typeof FILES): Promise<ReturnType<typeof parsePromptSection>> {
  const file = FILES[which];
  return parsePromptSection(file, await readFile(file, 'utf8'));
}

/** 陪跑一节恒真的节：`assemblePrompt` 对「一节都没启用」抛 `EMPTY_ASSEMBLY`。 */
const ALWAYS = { id: 'always', order: 1, render: (): string => '恒在', source: 'test://always' };

describe('视觉提示词节', () => {
  it('两节的 order 都落在插件区间里，且高于安全约束节', async () => {
    for (const [order, which] of [
      [54, 'vision'],
      [55, 'imageGen'],
    ] as const) {
      const parsed = await section(which);
      expect(parsed.order).toBe(order);
      expect(parsed.order).toBeGreaterThanOrEqual(PLUGIN_ORDER_RANGE.min);
      expect(parsed.order).toBeLessThanOrEqual(PLUGIN_ORDER_RANGE.max);
    }
  });

  /** **反向断言才杀得死变异**：只断言「现在这份过得了」的话，改回核心来源它照样过。 */
  it('按插件来源送审能过，换个越界的 order 就被拒', async () => {
    const parsed = await section('vision');
    const origin = visionPromptDir().origin;

    expect(() => assertOrderAllowed(parsed, origin)).not.toThrow();
    expect(() => assertOrderAllowed({ ...parsed, order: 25 }, origin)).toThrowError(PromptError);
  });

  it('目录项自报是插件贡献，插件标识与包内那份常量一致', () => {
    const entry = visionPromptDir();

    expect(entry.dir).toBe(VISION_PROMPTS_DIR);
    expect(entry.origin).toEqual({ kind: 'plugin', plugin: VISION_PLUGIN_ID });
  });

  it('两节 when 引用的标志名就是包导出的那两个', async () => {
    expect(await readFile(FILES.vision, 'utf8')).toContain(`when: ${VISION_PROMPT_FLAG}`);
    expect(await readFile(FILES.imageGen, 'utf8')).toContain(`when: ${IMAGE_GEN_PROMPT_FLAG}`);
  });

  it('两节各自独立开关：只配看图时，教生图的那一节一个字都不在', async () => {
    const sections = [ALWAYS, await section('vision'), await section('imageGen')];
    const flags = { [VISION_PROMPT_FLAG]: true, [IMAGE_GEN_PROMPT_FLAG]: false };

    const assembled = assemblePrompt(sections, { flags, vars: {} });

    expect(assembled.sections.map((one) => one.id)).toEqual(['always', 'vision']);
    expect(assembled.text).toContain('image_describe');
    expect(assembled.text).not.toContain('image_generate');
  });

  it('只配生图时，教看图的那一节一个字都不在', async () => {
    const sections = [ALWAYS, await section('vision'), await section('imageGen')];
    const flags = { [VISION_PROMPT_FLAG]: false, [IMAGE_GEN_PROMPT_FLAG]: true };

    const assembled = assemblePrompt(sections, { flags, vars: {} });

    expect(assembled.sections.map((one) => one.id)).toEqual(['always', 'image-gen']);
    expect(assembled.text).toContain('image_generate');
    expect(assembled.text).not.toContain('image_describe');
  });

  it('两样都没配时两节都不在', async () => {
    const sections = [ALWAYS, await section('vision'), await section('imageGen')];
    const flags = { [VISION_PROMPT_FLAG]: false, [IMAGE_GEN_PROMPT_FLAG]: false };

    expect(assemblePrompt(sections, { flags, vars: {} }).sections.map((one) => one.id)).toEqual([
      'always',
    ]);
  });
});
