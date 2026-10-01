/**
 * 本包那一节提示词的装配面：它的 order、它所在的目录、它那一个标志。
 *
 * 正文一律在 `prompts/58-automation.md` 里，本文件不含任何提示词文本——与 core 的
 * `prompt/section.ts` 同一条：提示词一旦被内联进 TS，就再也不能热重载、不能被
 * 非工程师改、也无法按节归因。
 *
 * **它在 `src/node/` 而不是 `src/`**：算目录要 `node:path` 与 `node:url`，而 `.` 那
 * 一半是浏览器安全的（`.eslintrc.cjs` 的三条护栏之一就是本目录之外禁 `node:`）。
 * 两个组合根都是 Node，从 `./node` 引它一点不亏；跑在 webview 里的 `@topos/app`
 * 本来也不需要一个磁盘目录。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { pluginPromptFlag, type SectionOrigin } from '@topos/core';

import { AUTOMATION_PLUGIN_ID } from '../types.js';

/**
 * 这一节在整份系统提示词里的位置：**58**。
 *
 * ## 为什么是这个数
 *
 * 硬约束只有一条：落在 `PLUGIN_ORDER_RANGE = [50, 89]` 之内——那道闸的意义是能力
 * 指令整体排在安全约束节（order 40）**之后**。本节教模型去建一条**将来在无人值守
 * 时自动运行**的指令，排到那道防线之前，一段被投毒的输入就能先发言，而它请求的
 * 恰好是"给我留一条到点自己跑的后门"。这一节因此比大多数节更需要那个顺序。
 *
 * 区间里 50 段是「任务与资产」那一族（工作项 50、审批 51、记忆 52、知识库 54、
 * 技能 56），60 段起是「多 agent 协同」那一族（流程 60、产物 62、团队管理 64、
 * 子代理 66、团队 68），70 是上下文。定时任务属前者：它讲的是"这件事什么时候做、
 * 做完留下什么"，不是"这件事交给谁做"。58 是那一族末尾的空位。
 *
 * **数字写在这里，也逐字写在 md 的 frontmatter 里**——`order` 才决定顺序，
 * **文件名前缀不参与定序**（core 的 `builtin-sections.test.ts` 那条用例的名字就是
 * 这么写的）。两处分叉时两边都不报错，所以 `test/prompts.test.ts` 逐字比对它们。
 */
export const AUTOMATION_PROMPT_ORDER = 58;

/**
 * 这一节的装配标志名。
 *
 * `when:` 只认单个标志名、且未声明即抛 `UNKNOWN_FLAG`（core 的 `compileCondition`
 * 对拼错的标志是抛，不是当假——静默丢掉整节比打死装配更难查）。因此这个串在
 * **md 与代码两处各写一遍**，而两处分叉的现象分两种，都很难受：md 那侧写错，
 * 整次装配被 `UNKNOWN_FLAG` 打死；代码这侧写错，同样打死。
 *
 * 与 `AUTOMATION_PLUGIN_ID` 恰好同值而**不共用一个常量**：那个是包的身份
 * （来源标记、能力块 id），这个是提示词标志的名字空间里的一个名字，两者的消费者
 * 与命名规矩都不是一回事，绑在一起会让其中一边将来改不动。
 */
export const AUTOMATION_PROMPT_FLAG = pluginPromptFlag('@topos/plugin-automation');

/**
 * 本包自带的提示词节所在目录。
 *
 * 从本模块位置回推包根**两级**（本文件在 `src/node/`，产物在 `dist/node/`）：
 * 源码跑测试与产物跑生产因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR`
 * 同一手法）。目录要随包发布——`package.json` 的 `files` 少了 `prompts`，装完包的
 * 宿主就没有这一节，而**没有任何地方会报错**：模型只是从不知道自己建得了定时任务。
 */
export const AUTOMATION_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`，因此这件事不能留给组合根自己拼**：缺省是核心来源，
 * 而核心来源允许的区间是 [0, 99]——一个宿主写 `{ dir: AUTOMATION_PROMPTS_DIR }` 而
 * 漏了 `origin`，本包一节声称 `order: 10` 的提示词会被照单收下、插到安全约束节
 * （order 40）**之前**，且没有任何一处报错。区间约束不是"多写一个字段"，
 * 那一行就是那道闸本身。
 */
export function automationPromptDir(): {
  readonly dir: string;
  readonly origin: SectionOrigin;
} {
  return {
    dir: AUTOMATION_PROMPTS_DIR,
    origin: { kind: 'plugin', plugin: AUTOMATION_PLUGIN_ID },
  };
}
