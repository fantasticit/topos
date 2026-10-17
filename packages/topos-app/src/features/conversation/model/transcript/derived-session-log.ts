/**
 * **派生会话干了什么：一个只读的回读入口**（U11，design §23.10）。
 *
 * 插件在当前会话上派生出去的那段隔离过程（例如一名派生运行）落在它自己的会话日志里；父会话的帧流
 * 只收结论，不收中间过程。卡片上的执行记录入口（描述符块 `derived-session`）让用户在被问起时
 * **查得到**那段过程，而不是让它常态上线。
 *
 * ## 三条边界
 *
 *  1. **只读。** 不发消息、不追问、不中断。
 *  2. **按需拉取。** 用户点开才去读那条日志。
 *  3. **不新造控制面方法，且声明来处。** 走已有的 `session.replay`，并带上父会话（当前会话）与
 *     所属插件（卡片 owner）；宿主按派生会话登记逐项核对，对不上一律拒读。平台不知道任何插件的
 *     派生规则——会话标识由插件交来，是不是当前会话派生的、归不归这个插件，由宿主裁决。
 */
import type { SessionReplay } from '@topos/core/observability';
import { parseDerivedSessionId } from '@topos/core/protocol';

/** 回读一条派生会话要的全部东西。 */
export interface DerivedSessionLogPort {
  /** 用户此刻开着的那条会话。入口指向的派生会话必须由它派生。 */
  readonly parentSessionId: string;
  /** 读一条派生会话的完整回放，并声明它归哪个插件。**只读**。 */
  readonly load: (sessionId: string, ownerPluginId: string) => Promise<SessionReplay>;
}

/**
 * 这个入口在当前会话里**能不能摆**：入口指向的会话必须是当前会话的直接派生。对不上就不摆——
 * 摆一个点了只会被宿主拒读的按钮，比不摆糟。真正的闸在宿主，这里只是不画假入口。
 */
export function derivedSessionReadable(parentSessionId: string, sessionId: string): boolean {
  return parentSessionId !== '' && parseDerivedSessionId(sessionId)?.parentId === parentSessionId;
}
