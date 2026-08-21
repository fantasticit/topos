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
    vars: { workspaceRoot: '/tmp/ws', runtimeInventory: '- node：/usr/bin/node' },
  }).text;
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

  it('这一节不随产物工具开关消失——关掉产物之后仍在', async () => {
    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);

    const ids = assemblePrompt(sections, {
      flags: CLOSED_OFF,
      vars: { workspaceRoot: '/tmp/ws', runtimeInventory: '- node：/usr/bin/node' },
    }).sections.map((section) => section.id);

    expect(ids).toContain('workspace');
  });
});
