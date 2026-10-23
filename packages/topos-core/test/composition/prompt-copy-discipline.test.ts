/**
 * **核心节的文风门禁**：口语词表 + 加粗密度上限。
 *
 * 提示词文风会被模型照搬到对用户的回复里——节里写「派活」「拍板」，模型对用户也这么说，
 * 而 `control/rules/user-facing-copy.md` 禁止的正是这些词。满篇加粗同理：它在节里是强调，到回复里
 * 就是噪音。裁决见 `openspec/changes/topos-prompt-copy-discipline`。
 *
 * 词表与阈值的唯一事实源是 `tools/eslint-plugin-topos/prompt-copy-patterns.cjs`，宿主与验收包
 * 各有一份同形用例（vitest 按包跑，不跨包读目录常量）。判据落在**词与计数**上，不比措辞。
 *
 * 扫的是两样东西：核心自带的 `prompts/*.md` 正文，以及运行时清单那一格的读法说明
 * （`describeRuntimeInventory` 在清单前后补的两句、清单缺席时的那一句）——后者渲染进
 * `20-tools.md`，同样是模型每一轮都读到的文字。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR } from '@/composition/prompts.js';
import { RUNTIME_INVENTORY_UNKNOWN, describeRuntimeInventory } from '@/node/agent-env.js';

const {
  BOLD_TOTAL_PER_KILO_CHARS,
  COLLOQUIAL_WORDS,
  boldBudgetOf,
  boldCountOf,
  charCountOf,
  scanColloquial,
  sectionBodyOf,
} = createRequire(import.meta.url)('eslint-plugin-topos/prompt-copy-patterns.cjs') as {
  readonly BOLD_TOTAL_PER_KILO_CHARS: number;
  readonly COLLOQUIAL_WORDS: readonly string[];
  readonly boldBudgetOf: (body: string) => number;
  readonly boldCountOf: (body: string) => number;
  readonly charCountOf: (body: string) => number;
  readonly scanColloquial: (text: string) => readonly { index: number; word: string }[];
  readonly sectionBodyOf: (text: string) => string;
};

interface Section {
  readonly name: string;
  readonly body: string;
}

async function builtinSections(): Promise<readonly Section[]> {
  const names = (await readdir(BUILTIN_PROMPTS_DIR)).filter((name) => name.endsWith('.md')).sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      body: sectionBodyOf(await readFile(path.join(BUILTIN_PROMPTS_DIR, name), 'utf8')),
    })),
  );
}

/** 清单那一格在场与缺席两种形态的全文。 */
function inventoryTexts(): readonly Section[] {
  return [
    {
      name: 'runtimeInventory(在场)',
      body: describeRuntimeInventory('node=/usr/bin/node;git=absent'),
    },
    { name: 'runtimeInventory(缺席)', body: RUNTIME_INVENTORY_UNKNOWN },
  ];
}

describe('核心节的文风门禁', () => {
  it('扫得到东西：词表非空、节非空，否则下面几条恒绿', async () => {
    expect(COLLOQUIAL_WORDS.length).toBeGreaterThan(0);
    expect((await builtinSections()).length).toBeGreaterThan(0);
  });

  it('核心节正文与运行时清单的读法说明都不含口语词', async () => {
    const hits = [...(await builtinSections()), ...inventoryTexts()].flatMap(({ name, body }) =>
      scanColloquial(body).map((hit) => `${name}: ${hit.word}`),
    );

    expect(hits).toEqual([]);
  });

  it('每一节的加粗处数不超过按节长折算的上限', async () => {
    const over = [...(await builtinSections()), ...inventoryTexts()]
      .filter(({ body }) => boldCountOf(body) > boldBudgetOf(body))
      .map(({ name, body }) => `${name}: ${boldCountOf(body)} > ${boldBudgetOf(body)}`);

    expect(over).toEqual([]);
  });

  it('核心节合计的加粗密度不超过上限', async () => {
    const sections = await builtinSections();
    const chars = sections.reduce((sum, { body }) => sum + charCountOf(body), 0);
    const bold = sections.reduce((sum, { body }) => sum + boldCountOf(body), 0);

    expect(bold).toBeLessThanOrEqual((chars * BOLD_TOTAL_PER_KILO_CHARS) / 1000);
  });
});
