/**
 * 本包的两个提示词标志。
 *
 * 单独成文件而不留在 `runtime.ts`：`child.ts` 要在派生配置里把它们关掉，而
 * `runtime.ts → suite.ts → child.ts` 已经是一条链，从 `child.ts` 回引 `runtime.ts`
 * 会把它绕成环。标志只是两个字符串，放在链的最底下谁都引得到。
 */
import { pluginPromptFlag } from '@topos/core';

/** 本包的 id。提示词目录的来源标识与它一致，`order` 越界时错误信息里印的就是它。 */
export const SUBAGENT_PLUGIN_ID = '@topos/plugin-subagent';

/** 标准 catalog 由插件 id 派生出的装配标志（`66-subagent.md` 的 `when`）。 */
export const SUBAGENT_PROMPT_FLAG = pluginPromptFlag(SUBAGENT_PLUGIN_ID);

/**
 * 「派发前要过用户确认」的动态标志（`67-subagent-ask.md` 的 `when`）。
 *
 * 由本插件在提示词贡献上声明（`plugin.ts` 的 `flagNames`），在运行附件里赋值
 * （`runtime.ts` 的 `subagentRunContribution().attach`）。判据与建工具时有没有确认闸是
 * **同一个字段**（`SubagentConfig.ask`）：那一小节说「用户会当场确认」，就必须真有人会来确认。
 */
export const SUBAGENT_ASK_PROMPT_FLAG = 'subagentAsk';
