/**
 * 「重复与残留」四条纪律里**只能软的那一半**，必须真的进了装配结果。
 *
 * 前三条的硬机制已经在工具面（`artifact_publish` 按摘要跳过、`memory_write` 按包含
 * 关系跳过、`subagent_start` 的 `retry_of` 计数），提示词只负责把**判断成分**说清楚：
 * 该不该改写、这份草稿还需不需要、要不要分拆任务——这些没有判据，机检不了。
 *
 * 断言的形式刻意是**这一节进没进装配结果 + 它有没有点到那个工具或那个目录的名字**，
 * 而不是措辞：措辞随时会改，而「产物节里根本没提 `artifact_search`」是一次真实的
 * 退化。点的名都是**标识**（工具名、参数名、目录名），不是文案——改它们等于改契约。
 *
 * 另有一条老账（`prompts/34-subagent.md` 的教训——**提示词不许要求模型做它手上没有
 * 工具的事**）随子代理一起搬去了 `@topos/plugin-subagent`：那一节与
 * `subagent_start` 的入参现在同包，用例贴着它们放才盯得住"任一边先改都会红"。
 */
import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, promptFlagsOf, type PromptFlags } from '@/composition';
import { assemblePrompt, loadPromptSections } from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';

const VARS = {
  workspaceRoot: '/tmp/ws',
  runtimeInventory: '- node：/usr/bin/node',
  today: '2026-08-22',
  assetCatalog: '- 某资产',
  expertCatalog: '- 某专家',
};

function off(): PromptFlags {
  return promptFlagsOf({ tools: [] });
}

async function assembleWith(patch: Partial<PromptFlags>) {
  const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);
  return assemblePrompt(sections, { flags: { ...off(), ...patch }, vars: VARS });
}

describe('重复与残留的提示词纪律', () => {
  /*
   * **产物那一条搬走了**（`@topos/plugin-artifact/test/prompts.test.ts`）。
   *
   * 它此前断言的是：`artifacts` 标志开着时装配结果里有 `artifacts` 这一节，
   * 且正文点到 `artifact_search`（"发之前先搜"这件事，模型得知道用哪个工具）。
   * 交付面外置之后这条留在这里是双重立不住的：`prompts/` 下已经没有产物那一节
   * （它现在是 `packages/topos-plugin-artifact/prompts/62-artifacts.md`），
   * `PromptFlags` 里也没有 `artifacts` 这个键，`@/tools/artifact-search` 这个模块
   * 整个不在了。用例贴着那一节与那个工具一起搬，才盯得住"任一边先改都会红"。
   */

  /*
   * **记忆那两条搬走了**（`@topos/plugin-memory`）。
   *
   * 原本这里有：
   *  - 「记忆节点到检索工具的名字：写之前先查同理」——`memory` 标志开着时装配结果里
   *    有 `memory` 这一节，且正文点到 `MEMORY_TOOL_NAMES[1]`（`memory_search`）；
   *  - 「记忆节里的删除说法，点的是 memory_remove 这个真有的工具」——关着时正文里
   *    一个 `MEMORY_TOOL_NAMES[2]`（`memory_remove`）都没有，开着时必须有。这条守的
   *    是 `prompts/34-subagent.md` 那笔老账的同一个形态：**提示词不许要求模型做一件
   *    它手上没有工具的事**，删工具与删这段话必须同生共死。
   *
   * 两条都立不住了，而且是双重立不住：`prompts/` 下已经没有记忆那一节（它现在是
   * `packages/topos-plugin-memory/prompts/52-memory.md`），`PromptFlags` 里也没有
   * `memory` 这个键，`@/tools/memory-tools` 这个模块整个不在了。
   *
   * 留在这里就是一张**空头支票**：`assembleWith({ memory: true })` 里那个键会被
   * `PromptFlags` 当成未知标志（要么类型报错，要么装配时 `UNKNOWN_FLAG`），而就算
   * 强行绕过去，`closed`/`opened` 两侧都找不到 `memory` 这一节——「为真则必在」永远
   * 不成立，「为假则一个字都不在」则永远成立。一半恒假、一半恒真，谁都不守。
   *
   * 记忆那一节自己的开关由 `packages/topos-plugin-memory/test/prompts.test.ts` 守。
   * 产物与草稿约定已经迁给 Artifact owner；本文件只守 core 自己拥有的用户输入区。
   */

  it('用户输入区住在恒启用的工作区节里——它与装没装插件无关', async () => {
    const closed = await assembleWith({});

    expect(closed.sections.some((section) => section.id === 'workspace')).toBe(true);
    expect(closed.text).toContain('uploads/');
    expect(closed.text).not.toContain('drafts/');
    expect(closed.text).not.toContain('out/');
  });
});
