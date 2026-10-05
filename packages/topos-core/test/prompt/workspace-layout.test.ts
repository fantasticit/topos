/**
 * 工作区里**哪个目录放什么**，模型必须在提示词里被告知，而目录名只许有一个家。
 *
 * Core 只拥有用户输入目录；产出目录与语义归对应插件 owner。
 */
import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, DEFAULT_UPLOADS_DIRNAME } from '@/composition';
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
  it('用户输入目录名来自 core 协议', () => {
    expect(DEFAULT_UPLOADS_DIRNAME).toBe('uploads');
  });

  it('恒启用的提示词只点名 core 拥有的用户输入目录', async () => {
    const text = await alwaysOnText();

    expect(text).toContain(`${DEFAULT_UPLOADS_DIRNAME}/`);
    expect(text).not.toContain('drafts/');
    expect(text).not.toContain('out/');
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
