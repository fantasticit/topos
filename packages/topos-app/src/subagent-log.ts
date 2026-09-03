/**
 * **子代理干了什么：一个只读的回读入口。**
 *
 * ## 它补的是哪个洞
 *
 * 协议次版本 9 裁定子代理的中间过程**一条都不上父会话的帧流**（那条裁决是对的：
 * 并发两个子代理时，"同一通道至多一个未结束文本段"当场就破了，实测形态是界面把父子
 * 两股思考逐字拼进同一行）。代价是用户面对的是一张写着「某专家运行中」的卡片，而
 * 「掐掉重派」这个已经存在的动作，在没有任何判断依据时就是掷骰子。
 *
 * 数据其实全在盘上：子代理跑在自己的会话里，日志落在 `<ws>/sessions/`，标识**可预测**
 * （`childSessionIdOf`）。缺的从来只是一个视图。
 *
 * ## 三条边界
 *
 *  1. **只读。** 不发消息、不追问、不中断——运行干预那一整套刚被整个撤销，理由是三条
 *     机理级缺陷（见 `openspec/changes/topos-rich-preview-and-agent-conversations` 的
 *     「撤销：第四阶段」）。把它换个名字重新引进来没有任何意义。
 *  2. **按需拉取。** 用户点开才去读那条日志。帧流那条裁决一个字都不动：这不是让子代理
 *     的中间过程常态上线，而是让它在被问起时**查得到**。
 *  3. **不新造控制面方法。** 走已有的 `session.replay`——它本来就收任意会话标识，对派生
 *     会话没有任何特殊处理（`topos-host` 的 `sessionReplay` 只做一件事：按标识读那份
 *     日志再折叠）。
 */
import { childSessionIdOf } from '@topos/plugin-subagent/session-id';
import type { SessionReplay } from '@topos/core/observability';

import type { HostBridge } from './host-bridge.js';
import { readSessionReplay } from './observability-commands.js';
import { subagentIdOfRow } from './transcript-subagent.js';

/**
 * 这一行的子代理，它自己那条会话日志叫什么。**算不出来就没有**（不是子代理行、
 * 行标识里没有子代理标识、或者还不知道当前是哪条会话）。
 *
 * **两段格式各由拥有它的那一方给**：行标识那一段来自 `transcript-subagent.ts`
 * （投影层拼的就是它），会话标识那一段来自 `@topos/plugin-subagent/session-id`
 * （子代理插件是它的主人）。这里一个字面量都不写——抄一份的下场是格式改动那天
 * 这个入口安静地指到一条不存在的会话，屏幕上只写「尚未留下记录」。
 *
 * **父会话为空时返回缺席，不是返回父会话**：那种时候拼出来的东西会以 `--sub-` 开头，
 * 是一条谁都不认识的标识；而更坏的近亲——直接把父会话交出去——会让用户点开一张
 * 子代理卡片，读到的是他此刻正看着的这一屏。
 */
export function subagentSessionIdOf(parentSessionId: string, rowId: string): string | undefined {
  const subagentId = subagentIdOfRow(rowId);
  if (parentSessionId === '' || subagentId === undefined) {
    return undefined;
  }
  return childSessionIdOf(parentSessionId, subagentId);
}

/**
 * 回读一个子代理的执行记录要的全部东西。
 *
 * **父会话标识摆在这里而不是每次现取**：卡片那一层拿不到会话（它只认得一个 `GuiRow`），
 * 而"这一行属于哪条对话"是回读的前提。
 */
export interface SubagentLogPort {
  /** 用户此刻开着的那条会话。子代理的日志标识由它派生。 */
  readonly parentSessionId: string;
  /** 读一条会话的完整回放。**只读**，且读的是哪条由调用方算好交进来。 */
  readonly load: (sessionId: string) => Promise<SessionReplay>;
}

/**
 * 装配这个入口，**没连上后台服务、或者还没有当前会话时整个不给**。
 *
 * 与 `contextUsageLoader` 同一条形状与同一条理由：给一个点了没反应的入口，比不摆那个
 * 入口糟得多。形状是一个可展开的对象，好让组合根那一侧只占一行。
 */
export function subagentLogPortOf(
  bridge: HostBridge | undefined,
  workspaceId: string,
  sessionId: string | null,
): { readonly subagentLog?: SubagentLogPort } {
  if (bridge === undefined || sessionId === null) {
    return {};
  }
  return {
    subagentLog: {
      parentSessionId: sessionId,
      /*
       * **带上工作区**，与 `run.inspect` / `session.replay` 的其它调用点一字不差的理由：
       * 宿主那边确实记着一个"当前工作区"，但靠它推断等于把顺序当成状态——用户快速切
       * 两下，这一问可能落在另一个工作区上，而回来的是一句"没有这条会话"。
       */
      load: (childSessionId: string) =>
        readSessionReplay(bridge, { sessionId: childSessionId, workspaceId }),
    },
  };
}
