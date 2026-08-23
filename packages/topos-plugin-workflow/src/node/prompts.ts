/**
 * 本插件自带的那一节提示词在哪。
 *
 * ## 为什么跟着包走，而不是留在 core 的 `prompts/`
 *
 * 提示词节是**数据**，`PromptSource` 吃的是真实目录（`WorkspaceConfig.promptDirs`）。
 * 一节讲流程标记的文本留在 core 里，就等于 core 仍然知道有"流程"这回事——而搬家的
 * 判据正是 core 不再认识它。
 *
 * ## order 从 30 改成 60
 *
 * `openspec/changes/topos-pluggable-core/tasks.md` 的映射表定死的。净效果只有一句话：
 * **能力指令整体移到安全约束节（`40-safety`，order 40）之后**，各能力节彼此的相对
 * 次序一字未变。理由是 `PLUGIN_ORDER_RANGE = [50, 89]` 守的那件事没有随"只有一种
 * 插件"的裁决失效——它挡的不是不受信的代码，是"安全约束节不再是最后的规范性发言"。
 *
 * 这次改动**不追溯**：既有会话的历史一个字节不变（装配结果的全文落在 `system.prompt`
 * 事件里），下一次运行会因为 `promptHash` 变了而追加一条新的。
 *
 * ## 文件名为什么也改了
 *
 * tasks.md 说的是"别在搬家之前改文件名"——那会把搬家的 diff 淹掉。这里是搬家**本身**，
 * 文件已经换了包、换了目录，顺手让文件名与 frontmatter 里的 order 一致，
 * 比留一个 `30-` 前缀却写着 `order: 60` 的文件强。前缀只给人看，定序看 frontmatter。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SectionOrigin } from '@topos/core';

import { WORKFLOW_PLUGIN_ID } from '../plugin.js';

/**
 * 包自带的提示词目录。
 *
 * 从本模块位置回推包根：`src/node/` 与 `dist/node/` 到包根都是两级，源码跑测试与
 * 产物跑生产因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 * 目录随包发布——`package.json` 的 `files` 含它。
 */
export const WORKFLOW_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`**：缺省是核心来源，而核心来源允许的区间是 [0, 99]——
 * 也就是说，忘了写这一行，一节声称 `order: 10` 的插件提示词会被照单收下，
 * 插到安全约束节**之前**。区间约束因此不是"多写一个字段"，它就是那道闸本身。
 */
export function workflowPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: WORKFLOW_PROMPTS_DIR, origin: { kind: 'plugin', plugin: WORKFLOW_PLUGIN_ID } };
}
