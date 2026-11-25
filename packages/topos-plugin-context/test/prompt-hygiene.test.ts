/**
 * **本包提示词节的卫生：只写现状与动作。**
 *
 * 词表与 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §1.5 的内部词闸
 * 同源；每包一份是因为 vitest 按包跑、跨包读目录常量违反包边界。
 *
 * 另有一条本包特有的判据：**回读说明不在这一节里。** 这一节挂在 `compaction` 标志上，
 * 自动压缩关着时整节不在，而溢出与 `blob_read` 无条件装配——「按定位符回读」这句话
 * 写在这里，恰好在最需要它的运行里缺席。它的落点是截断附注（`spill-policy.ts` 的
 * `spillNoteOf`），与截断同生共死。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { parsePromptSection } from '@topos/core';
import { CONTEXT_PROMPT_FLAG } from '@/runtime';
import { CONTEXT_PROMPTS_DIR } from '@/index';

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };
/** 事实源 + 本包追加的显式并集；事实源见 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。 */
const INTERNAL_JARGON: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  // 本包追加
  '模型',
  '运行时',
  '这不是',
  '没有任何东西会',
  '没有任何一处',
];

async function sections(): Promise<readonly { readonly name: string; readonly text: string }[]> {
  const names = (await readdir(CONTEXT_PROMPTS_DIR)).filter((name) => name.endsWith('.md'));
  return Promise.all(
    names.map(async (name) => ({
      name,
      text: await readFile(path.join(CONTEXT_PROMPTS_DIR, name), 'utf8'),
    })),
  );
}

describe('上下文提示词节的卫生', () => {
  it('有内容——空目录会让下面两条恒绿', async () => {
    expect((await sections()).length).toBeGreaterThan(0);
  });

  it('正文里不出现内部词与反驳句式', async () => {
    const hits = (await sections()).flatMap((one) =>
      INTERNAL_JARGON.filter((word) => one.text.includes(word)).map(
        (word) => `${one.name}: ${word}`,
      ),
    );

    expect(hits).toEqual([]);
  });

  it('历史恢复指导挂在自动改写标志上，工具可用性由独立运行贡献决定', async () => {
    for (const one of await sections()) {
      const section = parsePromptSection(one.name, one.text);
      expect(section.when?.({ flags: { [CONTEXT_PROMPT_FLAG]: false } })).toBe(false);
      expect(section.when?.({ flags: { [CONTEXT_PROMPT_FLAG]: true } })).toBe(true);
    }
  });
});
