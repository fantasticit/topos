/**
 * 终态闭锁：**每次运行恰好一个终态事件**（spec「中止与终态」）。
 *
 * 单独成文件，是因为这条性质值得被单独测——它靠的不该是"代码里只有一处调用"
 * 这种靠人盯的约定。好几条路径都想收尾：正常跑完、模型调用失败、工具根本没能执行、
 * 中止信号在任意阶段到达、宿主的事件出口自己抛错；它们还会彼此竞争
 * （中止到达时主流程往往正卡在一次模型请求上，之后它还会自己走完）。
 *
 * 闭锁把「不要发第二次」从一条纪律变成一件**结构上做不到的事**：
 * 第一个到的赢，之后的调用是空操作，且明确回报"我没发出去"。
 */
import type { AgentEvent, RunFinishedEvent } from '../protocol/events.js';

export interface TerminalGate {
  /** 发终态。返回本次是否真的发了出去——第二次起一律 false。 */
  settle(event: RunFinishedEvent): boolean;
  readonly fired: boolean;
}

export function createTerminalGate(emit: (event: AgentEvent) => void): TerminalGate {
  let fired = false;
  return {
    get fired(): boolean {
      return fired;
    },
    settle(event: RunFinishedEvent): boolean {
      if (fired) {
        return false;
      }
      fired = true;
      emit(event);
      return true;
    },
  };
}
