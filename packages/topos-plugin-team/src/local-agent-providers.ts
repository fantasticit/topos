/**
 * 本机命令行那几家。
 *
 * **这份表就是「支持哪几家」的唯一真相**：档案解析按它拒收（`runtimeOf`）、界面按它列
 * 候选、执行体按它取 provider。加一家只改这一行是**故意**的——从前每加一家都要在
 * 宿主里再写一份 argv 与一份流式读者，那两份现在都归 `@topos/plugin-external-agent`
 * 管了（`member-external-delegate.ts` 的文件头写着为什么）。
 *
 * **名字与 `@topos/plugin-external-agent` 那一侧逐字相同**（`topos-agent-runtime` D1）。
 * 此前这里写的是 `claude-code`（产品名），那边写的是 `claude`（厂商名），宿主里为此
 * 养着一张映射表；而 `antigravity` 只有那边有。同一个东西两个名字、且一边多一家，
 * 结果是「支持哪几家」有两个答案，用户在运行时那一档配好的东西这边认不出来。
 *
 * **不 import 对方的类型来对表**：那会把 `team → external-agent` 这条横向依赖引进来，
 * 而 CLAUDE.md 只认三条，它不在其中。两份字面量各写各的，由用例钉住它们相等。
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
