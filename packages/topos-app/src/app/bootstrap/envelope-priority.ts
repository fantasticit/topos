import { startTransition } from 'react';

import type { LiveAction } from '../composition/live-state.js';
import type { AgentEnvelope } from '../../platform/host/contracts/client-envelope.js';

/**
 * **流式帧是非紧急更新。**
 *
 * 模型输出时每秒几十帧，每一帧都让整棵树重渲。它们与用户的按键同属默认优先级的话，
 * 重渲就挡在按键前面——边看输出边打字时字会一顿一顿地出来。放进 transition，React
 * 可以先处理按键、再接着画输出；帧一条都不丢，只是画的时机可让。
 *
 * attach 的 pending 快照是历史投影的就绪边界，必须与帧一起提交，不能先显示空正文。
 * 常规状态、错误、队列、会话清单这些仍然同步落地——会话相位（按钮能不能按、
 * 停止键亮不亮）由 `status` 信封给出，晚一拍就是一次点错。**审批请求本身也是帧**
 * （`kind: 'request'`），同样走 transition：它的卡片在这次 transition 提交时出现，
 * 通常就在同一帧里；没有任何东西同步地等着它。
 */
export function isBackgroundEnvelope(envelope: AgentEnvelope): boolean {
  return (
    envelope.type === 'frame' ||
    envelope.type === 'frames' ||
    (envelope.type === 'status' && envelope.pending !== undefined)
  );
}

export function dispatchEnvelope(
  envelope: AgentEnvelope,
  dispatch: (action: LiveAction) => void,
): void {
  if (isBackgroundEnvelope(envelope)) {
    startTransition(() => {
      dispatch({ type: 'envelope', envelope });
    });
    return;
  }
  dispatch({ type: 'envelope', envelope });
}
