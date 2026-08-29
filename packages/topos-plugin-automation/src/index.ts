/**
 * `@topos/plugin-automation` 的**浏览器安全**入口。
 *
 * 这一半是形状与判定：任务长什么样、下一次什么时候触发、一份任意 JSON 合不合法、
 * 应用没运行的那段里错过了几次。它**不碰文件系统、不碰时钟以外的环境**，因此
 * 跑在 webview 里的 `@topos/app` 引得动——那正是它与 `./node` 分开的全部理由
 * （`design.md` §3）。
 *
 * 护栏是机检不是约定：本目录禁 `node:` 内置、对 `@topos/core` 根入口只许
 * `import type`、需要值时只许引 `@topos/core/protocol`（见 `.eslintrc.cjs`）。
 * 约定守不住的原因很具体——Vite 会把 `node:fs` externalize，一路编译通过，
 * 等到运行时才炸在用户屏幕上。
 */
export {};
