/**
 * 子代理会话标识的**格式，以及它的反向判定**。**本文件不 import 任何东西。**
 *
 * ## 为什么单独一个文件
 *
 * 这两个函数此前住在 `child.ts` 里，而那份文件的模块图上挂着 `@topos/core` 的根入口
 * 与 `@topos/plugin-work` ——读盘、起运行、装工具的那一半。于是**只想知道"某个子代理
 * 的日志叫什么"的消费者，得把整个运行时拖进自己的模块图**。桌面界面（`@topos/app`）
 * 正是这样一个消费者：它跑在 webview 里，引不动那一半，而它需要按标识去读那条日志
 * （`session.replay`）。
 *
 * 剩下的两条路都更糟：
 *
 *  - **抄一份 `--sub-` 字面量过去**——`child.ts` 与 `topos-host` 的 `session-logs.ts`
 *    各写着一整段说这件事为什么不行：改格式那天两端会悄悄不认，而现象只是"用户的
 *    任务列表里多出几条他没开过的对话"，没有任何一处会报错；
 *  - **让宿主再开一个 RPC 专门算这个标识**——`session.replay` 本来就收任意会话标识，
 *    为一次字符串拼接新造一条控制面方法，等于把格式知识换个地方再存一份。
 *
 * 因此切成这个**零依赖**的窄入口（`@topos/plugin-subagent/session-id`）：格式仍然
 * 只定义一次，而引它的代价是零。零依赖这件事由 `test/session-id.test.ts` 守着——
 * 哪天有人在这里 import 一样东西，那个窄入口就不再窄了，而 webview 里的失败形态是白屏。
 */

/**
 * 子代理会话标识的分隔记号。**格式只在本文件定义一次**：宿主要能反过来认出
 * 「这是一条子代理会话」，抄一份字面量过去，改格式那天两端会悄悄不认。
 */
const CHILD_SESSION_MARK = '--sub-';

/** 子代理会话标识：从子代理标识派生，**可预测**——排障时按标识就能找到它的日志。 */
export function childSessionIdOf(parentSessionId: string, subagentId: string): string {
  return `${parentSessionId}${CHILD_SESSION_MARK}${subagentId}`;
}

/**
 * 这条会话**是不是某个子代理的**。
 *
 * 子代理的日志与用户的对话住在同一个 `<ws>/sessions/` 目录里（那是刻意的：
 * 排障时按标识就能找到它）。代价是任何一处「把这个目录列出来」的地方都分不清
 * 两者——实测的形态是桌面端刷新之后，用户的任务列表里多出几条裸 UUID，
 * 他从来没开过那些对话；而且子代理标识以父标识开头，界面一截断，看着像一条重复。
 *
 * 判的是**格式**（两侧都得有东西），不是"含不含某个词"：一条叫 `sub-1` 或
 * `my-subway-notes` 的普通会话不该被牵连。
 */
export function isChildSessionId(sessionId: string): boolean {
  const at = sessionId.indexOf(CHILD_SESSION_MARK);
  return at > 0 && at + CHILD_SESSION_MARK.length < sessionId.length;
}
