/**
 * 本包自己那条错。**插件包抛不了 `HostError`**——那个类住在 `@topos/host`，而依赖
 * 方向是宿主依赖插件，反过来引一次就把两个组合根的装配倒过来了。
 *
 * 形态照 `@topos/plugin-memory` 的 `MemoryError`（`plugin-memory/src/types.ts`）：一个
 * 自带 `code` 的 `Error`，翻成宿主那条线上的错由**宿主自己**做一层
 * （`host/src/automation-rpc.ts` 的 `asHostError()`，照 `memory-rpc.ts` 的先例）。
 *
 * ## 为什么 `code` 沿用宿主从前那三个字面量
 *
 * 与 `MemoryError` 那份**刻意不同**：记忆那边的码是语义名（`invalid-input` 一类），
 * 翻译层负责把它映到宿主的码。这里三个码本身就是**线上那三个**——界面按它分岔
 * （`topos-app` 的 `use-automation.ts` 认 `AUTOMATION_TASK_CORRUPT`，用它决定
 * 那一页画什么），而搬家这件事不该让一个用户看得见的行为跟着变。
 *
 * 于是翻译层剩下的**不是改名，是补上宿主那一侧的两格**：`rpcCode`（界面据它判断
 * 「这是参数错，把它摆回表单」还是「这是宿主故障」）与 `HostError` 这个类型本身
 * （`control.ts` 的 `failure()` 只认它）。少了那一层，一条参数错会以 `-32000` 砸到
 * 用户脸上——同一条错，同一句话，指向完全不同的下一步。
 */

/**
 * 三档，**与从前 `HostError` 上那三个字面量逐字相同**。
 *
 * - `AUTOMATION_TASK_CORRUPT`——盘上那份任务文档读不回来（手工改坏、非法 JSON）。
 * - `AUTOMATION_TASK_INVALID`——调用方递进来的那份存不进去。它在宿主那侧是
 *   `-32602`（参数错），与上面那一档的下一步不同：这一条要用户改表单，那一条要
 *   用户改文件。
 * - `AUTOMATION_RUN_CORRUPT`——只追加的运行记录被外部程序改写过。
 */
export const AUTOMATION_ERROR_CODES = [
  'AUTOMATION_TASK_CORRUPT',
  'AUTOMATION_TASK_INVALID',
  'AUTOMATION_RUN_CORRUPT',
] as const;

export type AutomationErrorCode = (typeof AUTOMATION_ERROR_CODES)[number];

export class AutomationError extends Error {
  readonly code: AutomationErrorCode;

  constructor(code: AutomationErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AutomationError';
    this.code = code;
  }
}

export function isAutomationError(value: unknown): value is AutomationError {
  return value instanceof AutomationError;
}
