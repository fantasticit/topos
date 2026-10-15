/**
 * 子代理会话标识：子代理是**一种派生会话**，标识由平台的通用原语生成。
 *
 * ## 格式归谁
 *
 * 派生会话的格式只定义一次，在 `@topos/core/protocol` 的 `derivedSessionIdOf`
 * （`<父会话>--<记号>-<本地标识>`，design §23.10）。这里只持有**本插件登记的记号**
 * （与 `package.json` 的 `toposPlugin.declares.derivedSessions` 一致，由用例逐字比对），
 * 宿主按目录把这个记号归给本插件——宿主不再 import 本包去认子代理会话。
 *
 * ## 为什么仍是一个窄入口
 *
 * 桌面界面（`@topos/app`）跑在 webview 里，它需要按标识去读子代理那条日志
 * （`session.replay`），却引不动 `child.ts` 那一半（`@topos/core` 根入口、`@topos/plugin-work`）。
 * 因此这份文件只许引 `@topos/core/protocol`——那个入口零运行时依赖，浏览器安全由 core 的
 * `browser-safe-entries` 用例守着；本包的 `test/session-id.test.ts` 守着这里不多引一条边。
 */
import { derivedSessionIdOf, parseDerivedSessionId } from '@topos/core/protocol';

/** 本插件的包标识：宿主核对「这条派生会话是不是本插件的」时用它。 */
export const SUBAGENT_PLUGIN_ID = '@topos/plugin-subagent';

/** 本插件登记的派生会话记号。 */
export const SUBAGENT_SESSION_MARK = 'sub';

/** 子代理会话标识：从子代理标识派生，**可预测**——排障时按标识就能找到它的日志。 */
export function childSessionIdOf(parentSessionId: string, subagentId: string): string {
  return derivedSessionIdOf(parentSessionId, SUBAGENT_SESSION_MARK, subagentId);
}

/**
 * 这条会话**是不是某个子代理的**（最外一层派生出自本插件）。
 *
 * 判的是**格式**，不是"含不含某个词"：一条叫 `sub-1` 或 `my-subway-notes` 的普通会话不该被牵连。
 */
export function isChildSessionId(sessionId: string): boolean {
  return parseDerivedSessionId(sessionId)?.mark === SUBAGENT_SESSION_MARK;
}
