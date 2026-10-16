/**
 * 配置口袋里的键。**由本包导出成常量**，组合根引它而不是抄一遍字面量。
 *
 * 它与 `SUBAGENT_ASSIGNEE_KIND` 刻意是**同一个字符串**：一次部署里"装没装子代理"与
 * "工作项树上那些项归谁跑"说的是同一件事，两个常量各写一份就多一次拼错的机会。
 *
 * 单独成文件（与 `prompt-flags.ts` 同一理由）：`child.ts` 造派生配置时要按深度决定留不留
 * 这个键，而 `runtime.ts → suite.ts → child.ts` 已经是一条链，从 `child.ts` 回引 `runtime.ts`
 * 会把它绕成环。
 */
export const SUBAGENT_CONFIG_KEY = 'topos.subagent';
