/**
 * 工作区里**哪个目录放什么**，模型必须在提示词里被告知，而目录名只许有一个家。
 *
 * 三条约定：
 *
 *  - `drafts/`：中间产物（草稿、脚本、日志、缓存）。交付完成后由模型自己清掉。
 *  - `out/`：交付物。每轮结束被收录成产物（快照留存）。
 *  - `uploads/`：**用户**放进来的东西。模型不写它——那是别人的输入，不是它的工作面。
 *
 * 为什么这一节必须**恒启用**：它说的是工作区的形状，与装没装产物工具无关。
 * 挂在 `when: artifacts` 上的话，关掉产物工具的部署里模型就不知道 `drafts/` 是什么，
 * 而中间文件照样得往某处写——它会写在工作区根上，然后被输出目录收录器无视，
 * 用户看到一地散落的临时文件。
 *
 * 目录名只许有一个家：宿主要用 `uploads` 去落用户上传的文件、提示词要把三个名字
 * 写给模型、收录器要扫 `out`。抄成三份的后果不报错——改了名字，一半的代码还用旧的。
 */
import { describe, expect, it } from 'vitest';

import {
  BUILTIN_PROMPTS_DIR,
  DEFAULT_DRAFTS_DIRNAME,
  DEFAULT_OUTPUT_DIRNAME,
  DEFAULT_UPLOADS_DIRNAME,
} from '@/composition';
import { promptFlagsOf } from '@/composition';
import { assemblePrompt, loadPromptSections } from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';

/** 关掉一切能力：留下的就是恒启用的那几节。 */
const CLOSED_OFF = promptFlagsOf({ tools: [] });

async function alwaysOnText(): Promise<string> {
  const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);
  return assemblePrompt(sections, {
    flags: CLOSED_OFF,
    vars: {
      workspaceRoot: '/tmp/ws',
      runtimeInventory: '- node：/usr/bin/node',
      today: '2026-08-22',
    },
  }).text;
}

/**
 * 装配出来的正文里，提到某个词的那些句子。
 *
 * 按中文句号、冒号与换行切——提示词是分行的短句，按这三样切出来的单位就是「一句话」。
 */
function sentencesAbout(text: string, needle: string): readonly string[] {
  return text
    .split(/(?<=[。：\n])/u)
    .map((one) => one.trim())
    .filter((one) => one.includes(needle));
}

describe('工作区目录约定', () => {
  it('三个名字都从一个地方来', () => {
    expect([DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME, DEFAULT_UPLOADS_DIRNAME]).toEqual([
      'drafts',
      'out',
      'uploads',
    ]);
  });

  it('恒启用的提示词里点名了这三个目录', async () => {
    const text = await alwaysOnText();

    for (const dir of [DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME, DEFAULT_UPLOADS_DIRNAME]) {
      expect(text).toContain(`${dir}/`);
    }
  });

  /**
   * **没有上传时，不该有任何一句话把模型往 `uploads/` 引。**
   *
   * 实测形态：这一节此前逐字写着「要看他都给过什么，列一下 `uploads/`」，而它**每一轮
   * 都发**——于是模型每一轮都去列一遍，用户根本没上传过也列，上一轮会话上传的下一轮
   * 还去列。上传本来就带着路径进来（宿主把它写成 `@file{uploads/…}` 放进用户那条消息里），
   * 模型不需要任何发现机制。
   *
   * **判据落在装配出来的正文上，不是文件内容上**：这一节将来被拆开、被别的节接手，
   * 漏网的那一句同样会在这里红。判法是**数句子**而不是列黑名单——黑名单只挡得住原话，
   * 换个说法就漏；「提到 `uploads/` 的句子恰好一句，且那句讲的是别写它」这条，
   * 任何一句新加的引导句都会把计数顶到 2。
   */
  it('恒启用正文里 uploads/ 只出现一次，且那句讲的是「别写它」而不是「去看它」', async () => {
    const mentions = sentencesAbout(await alwaysOnText(), `${DEFAULT_UPLOADS_DIRNAME}/`);

    expect(mentions).toHaveLength(1);
    expect(mentions[0]).toMatch(/不往这里写/u);
    expect(mentions[0]).not.toMatch(/列|看看|翻|扫/u);
  });

  it('这一节不随产物工具开关消失——关掉产物之后仍在', async () => {
    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);

    const ids = assemblePrompt(sections, {
      flags: CLOSED_OFF,
      vars: {
        workspaceRoot: '/tmp/ws',
        runtimeInventory: '- node：/usr/bin/node',
        today: '2026-08-22',
      },
    }).sections.map((section) => section.id);

    expect(ids).toContain('workspace');
  });
});
