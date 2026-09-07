import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CORE_ORIGIN } from '@topos/core';
import { artifactPromptDir } from '@topos/plugin-artifact';
import { automationPromptDir } from '@topos/plugin-automation/node';
import { contextPromptDir } from '@topos/plugin-context';
import { memoryPromptDir } from '@topos/plugin-memory';
import { skillPromptDir } from '@topos/plugin-skill';
import { subagentPromptDir } from '@topos/plugin-subagent';
import { externalPromptDir } from '@topos/plugin-external-agent';
import { teamPromptDir } from '@topos/plugin-team';
import { wikiPromptDir } from '@topos/plugin-wiki';
import { workPromptDir } from '@topos/plugin-work';
import { workflowPromptDir } from '@topos/plugin-workflow/node';

/**
 * **桌面宿主自带的提示词节**所在目录。
 *
 * 为什么在这里而不在 `@topos/core`：core 的基础节是领域无关的运行时事实，它那边
 * 有一条守卫明写着基础节不带人格。而人格属于**部署方**——同一个运行时可以叫别的
 * 名字、对用户用别的口吻，那是装配时的选择，不是运行时的性质。
 *
 * 从本模块位置回推包根，`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`（与 core 的 `BUILTIN_PROMPTS_DIR` 同一手法）。
 * 目录要随包发布：`package.json` 的 `files` 少了它，装完包的宿主就没有人格节，
 * 而**没有任何地方会报错**——模型只是又开始自称"AI 助手"。
 */
export const HOST_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 传给 `openWorkspaceContext` 的形态。内置节仍然照常装，这是**追加**不是替换。
 *
 * 八块能力搬出 core 之后，它们那几节提示词**跟着各自的包走**——核心的 `prompts/`
 * 里已经只剩恒启用的那七节。目录**无条件加**，开关只在标志那一侧
 * （`run-wiring.ts` 的 `promptContext.flags`）。
 *
 * **两个方向的失败形态刚好相反，而只有一个是响的**：
 *
 *  - 目录加了、标志没声明 → `assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`，
 *    整份系统提示词当场装不出来。**响的**，跑一遍就知道。
 *  - 标志声明了、目录没加 → 那一节压根不在装配面里，于是**一个字都不报**：
 *    模型手里有 `work_create` / `subagent_start` / 黑板两件套，却从没被告知过。
 *    工作项、子代理、团队三块搬过来时正是这么漏的（变异检验逮到的）。
 *    `test/prompt-dirs.test.ts` 那条用例从此把两边绑在一起。
 *
 * **一律用各包导出的 `xPromptDir()`，不要自己拼 `{ dir }`**：那个函数带着
 * `origin: { kind: 'plugin' }`，缺了它就按核心来源算，允许区间从 [50, 89] 松成
 * [0, 99]——插件的节于是插得到安全约束节之前，而没有任何一处报错。
 */
export const HOST_PROMPT_DIRS = [
  /*
   * **宿主自己那个目录是核心来源，而这句话必须写出来。**
   *
   * 它装的是人格节（`05-persona.md`，order 5）——落在 [50, 89] 之外，只有核心来源
   * 拿得到那一格。从前不写也能跑（缺省就是核心），代价是这里与「专家插件的 prompts
   * 目录」长得一模一样，谁往这个数组里多加一行都不会有任何一处报错。现在漏标当场抛，
   * 而写下 `CORE_ORIGIN` 是一次表态：这个目录里的东西与运行时同信任级。
   */
  { dir: HOST_PROMPTS_DIR, origin: CORE_ORIGIN },
  workPromptDir(),
  workflowPromptDir(),
  subagentPromptDir(),
  externalPromptDir(),
  teamPromptDir(),
  memoryPromptDir(),
  contextPromptDir(),
  artifactPromptDir(),
  skillPromptDir(),
  /*
   * 知识库那一节。**目录无条件加，开关只在标志那一侧**（`run-wiring.ts` 的
   * `wikiPromptFlags`）——与上面每一项同一条规矩，两个方向的失败形态见本常量的头注。
   */
  wikiPromptDir(),
  /*
   * 定时任务那一节。**目录无条件加，开关只在标志那一侧**（`run-wiring.ts` 的
   * `AUTOMATION_PROMPT_FLAG`）——与上面每一项同一条规矩。
   *
   * 它从 `@topos/plugin-automation/node` 引而不是裸包名：那个包切两个入口，`.` 那一半
   * 是浏览器安全的（`@topos/app` 要引），而算一个磁盘目录要 `node:path`。
   */
  automationPromptDir(),
  /*
   * **视觉与外观刻意不在这张表上，那不是漏了。**
   *
   * 图像那两个包与 `@topos/plugin-app-theme` 一节提示词都不贡献：它们那三节
   * （`54-vision.md` / `55-image-gen.md` / `58-app-theme.md`，装配出来共 1,621 字符）
   * 逐句都是各自工具描述的同义复述，而系统提示词与工具描述**每一轮都发**，写两遍
   * 就付两遍钱。模型看见 `image_describe` / `theme_apply` 就知道自己看得了图、
   * 改得动外观——「有什么可用」不该由提示词讲。
   * 判据与守它的用例在两个包各自的 `test/no-prompt-section.test.ts`。
   */
] as const;
