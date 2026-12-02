/**
 * **最近一轮是不是本插件的引擎跑的**（按轮执行的会话展示）。
 *
 * 会话展示里的 `engineBinding` 回答「打开会话时下拉恢复成哪一行」。按轮执行的会话里最近一轮可能是
 * 主模型答的，那时不该把下拉恢复成引擎。判据只看平台的运行记账，从日志尾部往前找第一条：
 * 本插件认领那一轮的收场（`run.settled` 带 `claimedBy` 为本插件）即是；主模型的运行（`run.model`）
 * 即不是。都没有（旧的整会话持有会话、这一轮还没收场）按是处理，与从前一样。
 */
import type { SessionEvent } from '@topos/core';

import { EXTERNAL_AGENT_PLUGIN_ID } from '../../session-events.js';

export function lastTurnRanHere(records: readonly { readonly value: SessionEvent }[]): boolean {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const event = records[index]!.value;
    if (event.type === 'run.model') {
      return false;
    }
    if (event.type === 'run.settled' && event.claimedBy !== undefined) {
      return event.claimedBy === EXTERNAL_AGENT_PLUGIN_ID;
    }
  }
  return true;
}
