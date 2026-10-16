import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CORE_ORIGIN } from '@topos/core';

import { HOST_PROMPTS_DIR, HOST_PROMPT_DIRS } from '@/prompts.js';

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

describe('宿主静态提示词目录', () => {
  it('只包含宿主人格，不枚举任何插件目录', () => {
    expect(HOST_PROMPT_DIRS).toEqual([{ dir: HOST_PROMPTS_DIR, origin: CORE_ORIGIN }]);
  });
});

/**
 * 人格节是写给模型的：只写现状与动作，不写叙事（「那是你的器官」一类），引号只用「」
 * ——其余各节都是「」，一节里混进 “” 或 ""，模型拿到的是三种引号。
 */
describe('人格节的正文', () => {
  /** 事实源（`tools/eslint-plugin-topos/internal-jargon-patterns.cjs`）+ 本节追加的叙事词。 */
  const NARRATIVE_WORDS: readonly string[] = [...INTERNAL_JARGON_WORDS, '器官', '谈资'];

  it('不含叙事词，且不混用引号', async () => {
    const text = await readFile(path.join(HOST_PROMPTS_DIR, '05-persona.md'), 'utf8');
    const body = text.slice(text.indexOf('---', 3) + 3);

    expect(NARRATIVE_WORDS.filter((word) => body.includes(word))).toEqual([]);
    expect(/[“”"]/u.test(body)).toBe(false);
  });
});
