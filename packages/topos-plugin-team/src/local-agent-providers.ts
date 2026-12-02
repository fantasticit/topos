/**
 * 本机命令行那几家。
 *
 * **本机命令行运行方式已下线**：新建 Agent 不再提供它，也没有插件再向成员运行时槽贡献
 * `local-cli`。这份表只为**读得出旧档案**而留——档案解析按它拒收不认识的一家
 * （`runtimeOf`），已存的 `local-cli` 成员照常读出来，不让整份团队配置解析失败。
 *
 * ## 为什么单独一个文件
 *
 * 界面侧**取的是值**（创建 Agent 时那张运行时表按它决定收不收一家），而它原本住在
 * `agent-profile.ts`——那个文件顶上引着 `@topos/core`，那个入口导出 `scope/index.js`，
 * 里面 `scope/paths.ts` 第一行就是 `node:path`。**取值引用会把整条链拽进 webview 的包**，
 * 运行期炸成 `Module "node:path" has been externalized for browser compatibility`。
 * 取类型不会——类型编译期就擦掉了，所以界面侧那一堆 `import type` 一直相安无事。
 *
 * **这一类用例抓不到**：vitest 跑在 Node 里，`node:path` 本来就在，引错了照样全绿，
 * 只有真浏览器会炸。所以它由 `test/package/surface-browser-safe.test.ts` 那条图遍历
 * 守着，而不是靠人记得。**这个文件因此必须保持零 import。**
 */
export const LOCAL_AGENT_PROVIDERS = ['claude', 'codex', 'gemini', 'antigravity'] as const;
export type LocalAgentProvider = (typeof LOCAL_AGENT_PROVIDERS)[number];
