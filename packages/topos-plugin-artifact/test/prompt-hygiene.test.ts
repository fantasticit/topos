/**
 * **本包提示词节的卫生：只写现状与动作，条件与事实同条件。**
 *
 * 两条判据来自 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §一：
 *
 *  1. **内部词与反驳句式不进模型可见文本。** 词表与 design §1.5 的「内部词闸」同源
 *     （装配、宿主、接缝、本项目、本进程、模型……），外加几种只对开发者有意义的
 *     反驳句式（「这不是…」「没有任何机制」）。命中即说明注释里的设计论证又被原样
 *     写给了模型。
 *  2. **本包每一节的 `when` 只引用本包自己的标志。** 曾经考虑过给只读运行单开一节
 *     `when: readOnly`（core 的标志），但本包的提示词目录在插件**已加载但本轮未启用**
 *     时照样被装进 `promptDirs`（`topos-host/src/workspace-prompt-dirs.ts` 按 active
 *     装目录，启用与否只翻 `artifacts` 这个标志）。那一节会在工具表上没有
 *     `artifact_publish` 的运行里照常渲染——一段撒谎的提示词，而且不响。因此只读那
 *     半句并进 `62-artifacts.md`（`when: artifacts`），而这条判据钉住「别再开第二条路」。
 */
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { pluginPromptFlag } from '@topos/core';

import { ARTIFACT_PLUGIN_ID, ARTIFACT_PROMPTS_DIR, ARTIFACT_PROMPT_FLAG } from '@/runtime';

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
  const names = (await readdir(ARTIFACT_PROMPTS_DIR)).filter((name) => name.endsWith('.md'));
  return Promise.all(
    names.map(async (name) => ({
      name,
      text: await readFile(path.join(ARTIFACT_PROMPTS_DIR, name), 'utf8'),
    })),
  );
}

function whenOf(text: string): string | undefined {
  const block = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const line = block
    ?.split('\n')
    .map((one) => one.trim())
    .find((one) => one.startsWith('when:'));
  return line?.slice('when:'.length).trim();
}

describe('产物提示词节的卫生', () => {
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

  it('每一节的 when 都是本包自己的标志，不借 core 的标志开第二条路', async () => {
    const own = new Set([ARTIFACT_PROMPT_FLAG, pluginPromptFlag(ARTIFACT_PLUGIN_ID)]);
    const foreign = (await sections())
      .map((one) => ({ name: one.name, when: whenOf(one.text)?.replace(/^!/, '') }))
      .filter((one) => one.when !== undefined && !own.has(one.when));

    expect(foreign).toEqual([]);
  });
});
