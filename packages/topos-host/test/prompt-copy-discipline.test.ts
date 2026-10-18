/**
 * **宿主自带节的文风门禁**：人格节（`prompts/05-persona.md`）与运行时生成的称呼节
 * （`06-user.md`，正文在 `src/user-prompt.ts`）。
 *
 * 与 `@topos/core` 的 `test/composition/prompt-copy-discipline.test.ts` 同形，词表与阈值取同一
 * 事实源（`tools/eslint-plugin-topos/prompt-copy-patterns.cjs`）：vitest 按包跑，宿主的节只能在
 * 宿主这一侧扫。称呼节是生成的，判据落在**真写出来的那份文件**上，不对着源码字面量猜。
 */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { HOST_PROMPT_DIRS } from '@/prompts';
import { userPromptsDir, writeUserPromptSection } from '@/user-prompt';

const { COLLOQUIAL_WORDS, boldBudgetOf, boldCountOf, scanColloquial, sectionBodyOf } =
  createRequire(import.meta.url)('eslint-plugin-topos/prompt-copy-patterns.cjs') as {
    readonly COLLOQUIAL_WORDS: readonly string[];
    readonly boldBudgetOf: (body: string) => number;
    readonly boldCountOf: (body: string) => number;
    readonly scanColloquial: (text: string) => readonly { index: number; word: string }[];
    readonly sectionBodyOf: (text: string) => string;
  };

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

interface Section {
  readonly name: string;
  readonly body: string;
}

async function sectionsIn(dir: string): Promise<readonly Section[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.md')).sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      body: sectionBodyOf(await readFile(path.join(dir, name), 'utf8')),
    })),
  );
}

/** 宿主包自带的节，加上一份真写到盘上的称呼节。 */
async function hostSections(): Promise<readonly Section[]> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-host-copy-'));
  homes.push(home);
  await writeUserPromptSection(home, '示例称呼');
  const bundled = await Promise.all(HOST_PROMPT_DIRS.map((entry) => sectionsIn(entry.dir)));
  return [...bundled.flat(), ...(await sectionsIn(userPromptsDir(home)))];
}

describe('宿主节的文风门禁', () => {
  it('扫得到人格节与称呼节两份，否则下面几条恒绿', async () => {
    const sections = await hostSections();

    expect(COLLOQUIAL_WORDS.length).toBeGreaterThan(0);
    expect(sections.length).toBeGreaterThanOrEqual(2);
    expect(sections.some(({ body }) => body.includes('示例称呼'))).toBe(true);
  });

  it('人格节与称呼节都不含口语词', async () => {
    const hits = (await hostSections()).flatMap(({ name, body }) =>
      scanColloquial(body).map((hit) => `${name}: ${hit.word}`),
    );

    expect(hits).toEqual([]);
  });

  it('每一节的加粗处数不超过按节长折算的上限', async () => {
    const over = (await hostSections())
      .filter(({ body }) => boldCountOf(body) > boldBudgetOf(body))
      .map(({ name, body }) => `${name}: ${boldCountOf(body)} > ${boldBudgetOf(body)}`);

    expect(over).toEqual([]);
  });
});
