/**
 * **按轮执行：平台给的轮次标识 ↔ 本插件任务里的那一句。**
 *
 * 平台按轮认领一句时预先分配轮次标识（`PluginSessionInputContext.turn.runId`），并以它发运行开始、
 * 结束帧；这一轮的过程帧与实时帧必须带同一个标识，才会归进同一轮（耗时、处理记录）。本插件任务里的
 * 指令标识由任务管理器另取，两者靠这一句的输入标识（`inputId`）对上：认领启动时记下，呈现时查。
 *
 * 只活在进程里：宿主重启后平台那一轮早已不在，查不到就退回指令标识，与从前一样。
 */
import type { ExternalTask } from './task-types.js';

const LIMIT = 512;
const runs = new Map<string, string>();

function keyOf(sessionId: string, inputId: string): string {
  return `${sessionId}\0${inputId}`;
}

export function rememberTurnRun(sessionId: string, inputId: string, runId: string): void {
  const key = keyOf(sessionId, inputId);
  runs.delete(key);
  runs.set(key, runId);
  for (const oldest of runs.keys()) {
    if (runs.size <= LIMIT) {
      break;
    }
    runs.delete(oldest);
  }
}

/** 这条指令所在的那一轮；不是按轮认领进来的（或已被挤出）即 `undefined`。 */
export function turnRunOf(sessionId: string, inputId: string | undefined): string | undefined {
  return inputId === undefined ? undefined : runs.get(keyOf(sessionId, inputId));
}

/** 任务里这条指令（在跑的那句或刚收尾的那句）所在的那一轮，查不到退回指令标识。 */
export function presentationRunOf(task: ExternalTask, instructionId: string): string {
  const instruction = [task.current, task.lastInstruction].find((one) => one?.id === instructionId);
  return turnRunOf(task.ownerSessionId, instruction?.inputId) ?? instructionId;
}
