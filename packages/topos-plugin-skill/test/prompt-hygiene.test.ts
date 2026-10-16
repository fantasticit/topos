/**
 * **本包提示词节的卫生：只写现状与动作。**
 *
 * 词表与 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §1.5 的内部词闸
 * 同源；每包一份是因为 vitest 按包跑、跨包读目录常量违反包边界。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { SKILL_PROMPTS_DIR } from '@/index';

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
  const names = (await readdir(SKILL_PROMPTS_DIR)).filter((name) => name.endsWith('.md'));
  return Promise.all(
    names.map(async (name) => ({
      name,
      text: await readFile(path.join(SKILL_PROMPTS_DIR, name), 'utf8'),
    })),
  );
}

describe('技能提示词节的卫生', () => {
  it('有内容——空目录会让下面那条恒绿', async () => {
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
});
