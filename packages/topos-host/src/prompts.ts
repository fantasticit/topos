import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CORE_ORIGIN } from '@topos/core';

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
 * 宿主自己的提示词目录。插件目录只从 catalog 的 `prompt` 贡献进入；本文件不得
 * import、枚举或兜底安装任何具体插件。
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
] as const;

/**
 * 人设里「内部结构（…）」那一格的变量名：平台词，由宿主按已启用插件的声明填
 * （`run-wiring.ts`）。放在这里是为了让装配矩阵验收与接线用同一个名字。
 */
export const PLUGIN_INTERNAL_TERMS_VAR = 'pluginInternalTerms';

/**
 * 插件的提示词变量不得与宿主自己填的平台变量重名：重名时后写的会无声压掉前一个，
 * 人设里那一格就变成插件说了算。装配时调用，重名当场抛。
 */
export function assertPluginVarsDoNotShadowPlatform(
  pluginVars: Readonly<Record<string, string>>,
): void {
  if (Object.hasOwn(pluginVars, PLUGIN_INTERNAL_TERMS_VAR)) {
    throw new Error(`PLUGIN_PROMPT_VAR_SHADOWS_PLATFORM：${PLUGIN_INTERNAL_TERMS_VAR}`);
  }
}
